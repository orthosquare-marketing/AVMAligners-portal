// Invoices, payments and statements.
//
// Three rules shape all of it:
//
//   an invoice line keeps the rate it was billed at, not a lookup
//   nothing is deleted — a wrong match is reversed by a new row
//   a statement is worked out, never stored
//
// The third is the one worth arguing about. A stored closing balance is a
// number that can disagree with the rows it came from, and when it does,
// nobody can say which is right. Working it out from R09 and R10 every time
// is slower and cannot be wrong.

import { Router } from 'express';
import { z } from 'zod';

import { move, makeRef, SETTINGS , seqKey } from '@avm/core';
import { authorize, authorizeMove, withScope, needsModule, notYours } from '../middleware.js';
import { list, get } from '../handlers.js';

const validate = (schema) => (req, res, next) => {
  const r = schema.safeParse(req.body);
  if (!r.success) return next(r.error);
  req.body = r.data;
  next();
};

const rupeesToPaise = (rupees) => Math.round(Number(rupees) * 100);

// ---------------------------------------------------------------------------
// M22 · Invoices and payments
// ---------------------------------------------------------------------------

export function invoiceRoutes() {
  const r = Router();
  r.use(needsModule('M22'), withScope('invoices'));

  r.get('/', authorize('money', 'read'),
    list({ filterable: ['state', 'partner_id'], sort: { due_date: 1 } }));

  r.get('/:ref', authorize('money', 'read'), async (req, res, next) => {
    try {
      const found = await req.db.findOne('invoices', req.scoped({ ref: req.params.ref }));
      if (!found) return notYours(res);

      const { rows: lines } = await req.db.find(
        'invoice_lines', { invoice_ref: found.ref }, { limit: 200 });

      res.json({ ...req.redact(found), lines: lines.map((l) => req.redact(l)) });
    } catch (e) { next(e); }
  });

  /**
   * Raising an invoice against an approved plan.
   *
   * The rate is copied from the price list that is in force today, onto the
   * line in R09, and never looked up again. A price change next month must
   * not alter what this invoice says.
   */
  r.post('/', authorize('money', 'create'),
    validate(z.object({
      case_id: z.string().min(1),
      plan_id: z.string().min(1),
      lines: z.array(z.object({
        product: z.string().min(1),
        description: z.string().optional(),
        quantity: z.number().positive(),
        discount_rupees: z.number().nonnegative().default(0),
      })).min(1),
      tax_rate: z.number().min(0).max(100).default(18),
    })),
    async (req, res, next) => {
      try {
        const theCase = await req.db.findOne('cases', { _id: req.body.case_id });
        if (!theCase) return res.status(400).json({ error: 'No such case.' });

        const plan = await req.db.findOne('plans', { _id: req.body.plan_id });
        if (!plan || plan.state !== 'approved' || !plan.approval_id) {
          return res.status(409).json({
            error: 'An invoice is raised when a plan is approved, and this one is not.',
            code: 'GUARD',
          });
        }

        const existing = await req.db.findOne('invoices', { plan_id: String(plan._id) });
        if (existing) {
          return res.status(409).json({
            error: `This plan has already been invoiced, on ${existing.ref}.`,
            code: 'CONFLICT',
          });
        }

        const partner = await req.db.findOne('partners', { _id: theCase.partner_id });
        if (!partner) return res.status(400).json({ error: 'No such partner.' });

        const priceList = await req.db.findOne('price_lists', {
          state: 'live',
          customer_type: partner.type,
          supply_type: theCase.supply_type ?? partner.supply_type_default ?? 'full',
        });
        if (!priceList) {
          return res.status(409).json({
            error: `There is no live price list for a ${partner.type} on ${theCase.supply_type} supply.`,
            code: 'GUARD',
          });
        }

        const now = new Date();
        const year = now.getFullYear();
        const seq = await req.db.nextSeq(seqKey('invoice', now));
        const ref = makeRef('invoice', seq, { year });

        let total = 0;
        let taxTotal = 0;
        const written = [];

        for (const line of req.body.lines) {
          const rate = priceList.rates?.find((x) => x.product === line.product);
          if (!rate) {
            return res.status(409).json({
              error: `${line.product} is not on price list ${priceList.name}.`,
            });
          }
          const discount = rupeesToPaise(line.discount_rupees);
          const gross = rate.rate_paise * line.quantity - discount;
          const tax = Math.round(gross * (req.body.tax_rate / 100));
          const amount = gross + tax;

          written.push({
            at: now,
            invoice_ref: ref,
            partner_id: partner._id,
            case_ref: theCase.ref,
            product: line.product,
            description: line.description ?? null,
            quantity: line.quantity,
            rate_paise: rate.rate_paise,
            discount_paise: discount,
            tax_rate: req.body.tax_rate,
            tax_paise: tax,
            amount_paise: amount,
            // Copied, not referenced. This is the whole point.
            price_list_id: String(priceList._id),
            price_list_in_force_from: priceList.in_force_from,
            case_id: String(theCase._id),
            actor_id: req.user.id,
            actor_role: req.user.role,
            actor_name: req.user.name,
            created_by: req.user.id,
            release: req.release,
          });

          total += amount;
          taxTotal += tax;
        }

        for (const line of written) await req.db.insert('invoice_lines', line);

        const days = SETTINGS.payment_terms_days ?? partner.payment_terms_days;
        const invoice = await req.db.insert('invoices', {
          ref,
          partner_id: partner._id,
          case_id: String(theCase._id),
          plan_id: String(plan._id),
          einvoice_number: null,
          total_paise: total,
          tax_paise: taxTotal,
          paid_paise: 0,
          // Null until somebody decides D-payment terms. A due date invented
          // here would start a reminder clock nobody agreed to.
          due_date: days ? new Date(now.getTime() + days * 86400000) : null,
          state: 'raised',
          state_changed_at: now,
          state_changed_by: req.user.id,
          created_at: now,
          created_by: req.user.id,
          updated_at: now,
          updated_by: req.user.id,
        });

        await req.audit('invoice.raise', 'invoice', ref, { after: { total_paise: total } });

        res.status(201).json({
          ...req.redact(invoice),
          lines: written.length,
          note: days ? undefined
            : 'No due date: payment_terms_days has not been decided, and neither has this partner\'s own terms.',
        });
      } catch (e) { next(e); }
    });

  /**
   * Filing with the e-invoicing provider.
   *
   * Decision D02 — which provider — has not been taken, so there is nothing
   * to call. Rather than inventing a number, the route accepts one that has
   * been obtained by hand and records who entered it. When the provider is
   * chosen, this is the one place that changes.
   */
  r.post('/:ref/file', authorize('money', 'approve'),
    validate(z.object({ einvoice_number: z.string().min(6) })),
    async (req, res, next) => {
      try {
        const found = await req.db.findOne('invoices', req.scoped({ ref: req.params.ref }));
        if (!found) return notYours(res);

        const updated = await req.db.update('invoices', { _id: found._id }, {
          einvoice_number: req.body.einvoice_number,
          updated_at: new Date(),
          updated_by: req.user.id,
        });

        const out = move('invoice', updated, 'filed', req.user, {});
        if (!out.ok) {
          return res.status(409).json({ error: out.reason, code: out.code });
        }
        const filed = await req.db.update('invoices', { _id: found._id }, {
          ...out.patch, updated_at: new Date(), updated_by: req.user.id,
        });

        await req.audit('invoice.filed', 'invoice', found.ref, {
          after: req.body.einvoice_number,
        });
        res.json({
          ...req.redact(filed),
          note: 'Entered by hand. No e-invoicing provider has been chosen yet (decision D02).',
        });
      } catch (e) { next(e); }
    });

  r.post('/:ref/state', authorizeMove('money'),
    validate(z.object({ to: z.string().min(1), reason: z.string().optional(), replacement_ref: z.string().optional() })),
    async (req, res, next) => {
      try {
        const found = await req.db.findOne('invoices', req.scoped({ ref: req.params.ref }));
        if (!found) return notYours(res);

        const out = move('invoice', found, req.body.to, req.user, {
          reason: req.body.reason,
          replacement_ref: req.body.replacement_ref,
          matched_paise: found.paid_paise ?? 0,
        });
        if (!out.ok) {
          const status = out.code === 'NOT_YOURS_TO_MOVE' ? 403 : 409;
          return res.status(status).json({ error: out.reason, code: out.code });
        }

        const patch = { ...out.patch, updated_at: new Date(), updated_by: req.user.id };
        if (req.body.to === 'cancelled') {
          patch.cancelled_reason = req.body.reason ?? null;
          patch.replaced_by = req.body.replacement_ref ?? null;
        }

        const updated = await req.db.update('invoices', { _id: found._id }, patch);
        await req.audit(out.audit.action, 'invoice', found.ref, {
          before: out.audit.before, after: out.audit.after, reason: req.body.reason,
        });
        res.json(req.redact(updated));
      } catch (e) { next(e); }
    });

  return r;
}

// ---------------------------------------------------------------------------
// Payments
// ---------------------------------------------------------------------------

export function paymentRoutes() {
  const r = Router();
  r.use(needsModule('M22'), withScope('payments'));

  r.get('/', authorize('money', 'read'),
    list({ filterable: ['state', 'partner_id', 'method'], sort: { received_at: -1 } }));

  /** Money in. Receipted into R10, which is append-only, so a receipt number
   *  given to a partner can never quietly change. */
  r.post('/', authorize('money', 'create'),
    validate(z.object({
      partner_id: z.string().min(1),
      method: z.enum(['neft', 'rtgs', 'upi', 'cheque', 'cash', 'razorpay', 'adjustment']),
      reference: z.string().nullish(),
      rupees: z.number().positive(),
      received_at: z.coerce.date(),
      matched_to: z.array(z.string()).default([]),
    })),
    async (req, res, next) => {
      try {
        const amount = rupeesToPaise(req.body.rupees);
        const now = new Date();
        const year = now.getFullYear();
        const seq = await req.db.nextSeq(seqKey('receipt', now));
        const receiptRef = makeRef('receipt', seq, { year });

        // Match what we can, and refuse to over-apply: money cannot be
        // matched to more than an invoice is owed.
        let left = amount;
        const applied = [];
        for (const ref of req.body.matched_to) {
          const inv = await req.db.findOne('invoices', { ref, partner_id: req.body.partner_id });
          if (!inv) return res.status(400).json({ error: `No invoice ${ref} for this partner.` });
          const owed = (inv.total_paise ?? 0) - (inv.paid_paise ?? 0);
          const take = Math.min(owed, left);
          if (take <= 0) continue;
          applied.push({ ref, take });
          left -= take;
        }

        const payment = await req.db.insert('payments', {
          partner_id: req.body.partner_id,
          method: req.body.method,
          reference: req.body.reference ?? null,
          amount_paise: amount,
          received_at: req.body.received_at,
          matched_to: applied.map((a) => a.ref),
          receipt_ref: receiptRef,
          state: applied.length ? 'matched' : 'unmatched',
          state_changed_at: now,
          state_changed_by: req.user.id,
          created_at: now,
          created_by: req.user.id,
          updated_at: now,
          updated_by: req.user.id,
        });

        await req.db.insert('receipts', {
          at: now,
          receipt_ref: receiptRef,
          partner_id: req.body.partner_id,
          method: req.body.method,
          bank_reference: req.body.reference ?? null,
          amount_paise: amount,
          matched_to: applied.map((a) => a.ref),
          actor_id: req.user.id,
          actor_role: req.user.role,
          actor_name: req.user.name,
          created_by: req.user.id,
          release: req.release,
        });

        for (const a of applied) {
          const inv = await req.db.findOne('invoices', { ref: a.ref });
          const paid = (inv.paid_paise ?? 0) + a.take;
          const patch = { paid_paise: paid, updated_at: now, updated_by: req.user.id };
          if (paid >= (inv.total_paise ?? 0)) {
            patch.state = 'paid';
            patch.state_changed_at = now;
            patch.state_changed_by = req.user.id;
          } else if (inv.state === 'sent' || inv.state === 'overdue') {
            patch.state = 'part_paid';
            patch.state_changed_at = now;
            patch.state_changed_by = req.user.id;
          }
          await req.db.update('invoices', { _id: inv._id }, patch);
        }

        await req.audit('payment.receive', 'payment', receiptRef, {
          after: { amount_paise: amount, matched: applied.length },
        });

        res.status(201).json({
          ...req.redact(payment),
          unapplied_paise: left,
          note: left > 0 ? 'Some of this is unapplied and sits on the partner account.' : undefined,
        });
      } catch (e) { next(e); }
    });

  /**
   * Reversing a wrong match.
   *
   * A new row that names the one it reverses. The original stays exactly as
   * it was, which is what makes a mistake visible instead of tidied away.
   */
  r.post('/:ref/reverse', authorize('money', 'approve'),
    validate(z.object({ reason: z.string().min(5) })),
    async (req, res, next) => {
      try {
        const found = await req.db.findOne('payments', req.scoped({ receipt_ref: req.params.ref }));
        if (!found) return notYours(res);
        if (found.state === 'refunded') {
          return res.status(409).json({ error: 'This payment has already been reversed.' });
        }

        const now = new Date();
        const year = now.getFullYear();
        const seq = await req.db.nextSeq(seqKey('receipt', now));
        const reversalRef = makeRef('receipt', seq, { year });

        await req.db.insert('receipts', {
          at: now,
          receipt_ref: reversalRef,
          partner_id: found.partner_id,
          method: 'adjustment',
          amount_paise: -(found.amount_paise ?? 0),
          matched_to: found.matched_to ?? [],
          reverses: found.receipt_ref,
          corrects: found.receipt_ref,
          correction_reason: req.body.reason,
          actor_id: req.user.id,
          actor_role: req.user.role,
          actor_name: req.user.name,
          created_by: req.user.id,
          release: req.release,
        });

        // Put the money back on the invoices it was taken off.
        for (const ref of found.matched_to ?? []) {
          const inv = await req.db.findOne('invoices', { ref });
          if (!inv) continue;
          const paid = Math.max(0, (inv.paid_paise ?? 0) - (found.amount_paise ?? 0));
          await req.db.update('invoices', { _id: inv._id }, {
            paid_paise: paid,
            state: paid === 0 ? 'sent' : 'part_paid',
            state_changed_at: now,
            state_changed_by: req.user.id,
            updated_at: now,
            updated_by: req.user.id,
          });
        }

        const updated = await req.db.update('payments', { _id: found._id }, {
          state: 'refunded',
          state_changed_at: now,
          state_changed_by: req.user.id,
          state_reason: req.body.reason,
          updated_at: now,
          updated_by: req.user.id,
        });

        await req.audit('payment.reverse', 'payment', found.receipt_ref, {
          after: reversalRef, reason: req.body.reason,
        });

        res.json({ ...req.redact(updated), reversal_ref: reversalRef });
      } catch (e) { next(e); }
    });

  return r;
}

// ---------------------------------------------------------------------------
// M23 · Statements
// ---------------------------------------------------------------------------

export function statementRoutes() {
  const r = Router();
  r.use(needsModule('M23'), withScope('invoices'));

  /**
   * GET /api/statements/:partner_id?from=&to=
   *
   * Worked out from R09 and R10 every time it is asked for. Nothing is
   * stored, so there is no closing balance that can disagree with the rows
   * it came from.
   */
  r.get('/:partner_id', authorize('money', 'read'), async (req, res, next) => {
    try {
      const partner = await req.db.findOne('partners', { _id: req.params.partner_id });
      if (!partner) return notYours(res);

      // A partner may ask for its own statement and no other.
      if (req.user.partner_id && req.user.partner_id !== req.params.partner_id) {
        return notYours(res);
      }

      const from = req.query.from ? new Date(req.query.from) : new Date('2000-01-01');
      const to = req.query.to ? new Date(req.query.to) : new Date();

      const [{ rows: lines }, { rows: receipts }] = await Promise.all([
        req.db.find('invoice_lines', { partner_id: req.params.partner_id }, { limit: 5000 }),
        req.db.find('receipts', { partner_id: req.params.partner_id }, { limit: 5000 }),
      ]);

      const within = (d) => new Date(d) >= from && new Date(d) <= to;

      const billedBefore = lines.filter((l) => new Date(l.at) < from)
        .reduce((t, l) => t + (l.amount_paise ?? 0), 0);
      const paidBefore = receipts.filter((x) => new Date(x.at) < from)
        .reduce((t, x) => t + (x.amount_paise ?? 0), 0);
      const opening = billedBefore - paidBefore;

      const billed = lines.filter((l) => within(l.at));
      const paid = receipts.filter((x) => within(x.at));

      const billedTotal = billed.reduce((t, l) => t + (l.amount_paise ?? 0), 0);
      const paidTotal = paid.reduce((t, x) => t + (x.amount_paise ?? 0), 0);

      // Grouped by invoice, because that is how a partner reads it.
      const byInvoice = {};
      for (const l of billed) {
        byInvoice[l.invoice_ref] ??= { ref: l.invoice_ref, case_ref: l.case_ref, at: l.at, amount_paise: 0 };
        byInvoice[l.invoice_ref].amount_paise += l.amount_paise ?? 0;
      }

      res.json({
        partner: { _id: partner._id, ref: partner.ref, name: partner.name },
        from, to,
        opening_paise: opening,
        invoices: Object.values(byInvoice).sort((a, b) => new Date(a.at) - new Date(b.at)),
        receipts: paid.map((x) => ({
          ref: x.receipt_ref, at: x.at, method: x.method,
          amount_paise: x.amount_paise, reverses: x.reverses ?? null,
        })).sort((a, b) => new Date(a.at) - new Date(b.at)),
        billed_paise: billedTotal,
        received_paise: paidTotal,
        closing_paise: opening + billedTotal - paidTotal,
        worked_out_from: 'registers',
      });
    } catch (e) { next(e); }
  });

  return r;
}
