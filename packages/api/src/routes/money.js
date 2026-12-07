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

import { move, makeRef, seqKey, SETTINGS, ALIGNER } from '@avm/core';
import { authorize, authorizeMove, withScope, needsModule, notYours } from '../middleware.js';
import { list, get } from '../handlers.js';

const validate = (schema) => (req, res, next) => {
  const r = schema.safeParse(req.body);
  if (!r.success) return next(r.error);
  req.body = r.data;
  next();
};

const rupeesToPaise = (rupees) => Math.round(Number(rupees) * 100);

/**
 * Who the register says took the money when a gateway did.
 *
 * Not a person, and deliberately not whichever person last touched the
 * invoice. A register row that named a colleague for an act a machine
 * performed is the same lie the role view was built to avoid.
 */
const GATEWAY_ACTOR = { id: 'razorpay', role: 'gateway', name: 'Razorpay (webhook)' };

/**
 * The aligners an account ordered, credited now that the invoice is paid.
 *
 * Gaurav, 07-12-2026: "We are not giving credit to partners." An account's
 * own order therefore raises an invoice and nothing else — the block appears
 * here, when the money does, because this is the only place that knows it
 * arrived. Accounts selling a block face to face still credit it there and
 * then: they have agreed how it is being paid for, and this is only for the
 * door a partner lets themselves in through.
 *
 * Idempotent on the invoice reference. A webhook that arrives twice, or a
 * payment matched and then matched again, must not hand out the block twice
 * — and the ledger is written once and never edited, so the guard has to be
 * before the insert rather than a correction after it.
 */
async function creditPaidBlock(req, invoice, actor, now) {
  const already = await req.db.findOne('aligner_credits', { invoice_ref: invoice.ref });
  if (already) return;

  // Only a block bought through the ordering door, which is the only kind
  // that was left uncredited. A line naming a case is treatment being
  // billed, not aligners being bought.
  const { rows: lines } = await req.db.find(
    'invoice_lines', { invoice_ref: invoice.ref, product: ALIGNER }, { limit: 5 });
  const line = lines.find((l) => !l.case_ref && (l.quantity ?? 0) > 0);
  if (!line) return;

  const seq = await req.db.nextSeq(seqKey('aligner_credit', now));
  await req.db.insert('aligner_credits', {
    at: now,
    credit_ref: makeRef('aligner_credit', seq, { date: now }),
    partner_id: String(invoice.partner_id),
    kind: 'purchased',
    aligners: line.quantity,
    rate_paise: line.rate_paise ?? null,
    invoice_ref: invoice.ref,
    engagement: line.engagement ?? null,
    case_ref: null,
    arch: null,
    set_from: null,
    set_to: null,
    reason: null,
    actor_id: actor.id,
    actor_role: actor.role,
    actor_name: actor.name,
    created_by: actor.id,
    release: req.release,
  });

  await req.audit('aligner_credit.released', 'invoice', invoice.ref, {
    after: { aligners: line.quantity, on: 'payment' },
  });
}

/**
 * Money in, from wherever it came.
 *
 * Accounts keying in a bank transfer and Razorpay posting a webhook are the
 * same act: a receipt into R10, which is append-only, and the invoices it
 * covers brought up to date. Written once because two copies of "how money
 * is applied" is two sets of arithmetic to disagree, and the one that
 * disagrees quietly is the one nobody is looking at.
 *
 * `actor` is passed rather than read off the request: a webhook has no user,
 * and the register will not take a row without somebody's name against it.
 * What it gets is the gateway's name, which is the truth — a machine took
 * this money, and the register should say so rather than borrow whichever
 * person happened to be signed in.
 *
 * Over-applying is refused rather than rounded away: money cannot be matched
 * to more than an invoice is owed, and what is left over sits on the partner
 * account where a person can see it.
 */
async function receiveMoney(req, {
  partner_id, method, reference, amountPaise, receivedAt, matchTo = [], actor,
}) {
  const now = new Date();
  const seq = await req.db.nextSeq(seqKey('receipt', now));
  const receiptRef = makeRef('receipt', seq, { year: now.getFullYear() });

  let left = amountPaise;
  const applied = [];
  for (const ref of matchTo) {
    const inv = await req.db.findOne('invoices', { ref, partner_id });
    if (!inv) return { error: `No invoice ${ref} for this partner.` };
    const owed = (inv.total_paise ?? 0) - (inv.paid_paise ?? 0);
    const take = Math.min(owed, left);
    if (take <= 0) continue;
    applied.push({ ref, take });
    left -= take;
  }

  const payment = await req.db.insert('payments', {
    partner_id,
    method,
    reference: reference ?? null,
    amount_paise: amountPaise,
    received_at: receivedAt ?? now,
    matched_to: applied.map((a) => a.ref),
    receipt_ref: receiptRef,
    state: applied.length ? 'matched' : 'unmatched',
    state_changed_at: now,
    state_changed_by: actor.id,
    created_at: now,
    created_by: actor.id,
    updated_at: now,
    updated_by: actor.id,
  });

  await req.db.insert('receipts', {
    at: now,
    receipt_ref: receiptRef,
    partner_id,
    method,
    bank_reference: reference ?? null,
    amount_paise: amountPaise,
    matched_to: applied.map((a) => a.ref),
    actor_id: actor.id,
    actor_role: actor.role,
    actor_name: actor.name,
    created_by: actor.id,
    release: req.release,
  });

  for (const a of applied) {
    const inv = await req.db.findOne('invoices', { ref: a.ref });
    const paid = (inv.paid_paise ?? 0) + a.take;
    const patch = { paid_paise: paid, updated_at: now, updated_by: actor.id };
    if (paid >= (inv.total_paise ?? 0)) {
      patch.state = 'paid';
      patch.state_changed_at = now;
      patch.state_changed_by = actor.id;
    } else if (inv.state === 'sent' || inv.state === 'overdue') {
      patch.state = 'part_paid';
      patch.state_changed_at = now;
      patch.state_changed_by = actor.id;
    }
    await req.db.update('invoices', { _id: inv._id }, patch);
    if (patch.state === 'paid') await creditPaidBlock(req, inv, actor, now);
  }

  return { payment, receiptRef, matched: applied, unapplied: left };
}

// ---------------------------------------------------------------------------
// M22 · Invoices and payments
// ---------------------------------------------------------------------------

/**
 * How many aligners each of these invoices is for.
 *
 * Counted from its lines rather than stored on the invoice, for the usual
 * reason: a quantity kept in two places is a quantity that can disagree with
 * itself, and this one has already done so once — a re-seed appending lines
 * to invoices it recreated under the same references left INV-2026-9444
 * showing a total of ₹19,700 above six lines adding to ₹1,14,600.
 *
 * The list showed a CASE column before 06-12-2026, which is a dash on every
 * row now that an invoice is for a block bought against the account rather
 * than for a case.
 */
async function withQuantity(req, rows) {
  const refs = rows.map((i) => i.ref).filter(Boolean);
  if (!refs.length) return;

  const { rows: lines } = await req.db.find(
    'invoice_lines', { invoice_ref: { $in: refs } }, { limit: 4000 });

  const counted = new Map();
  for (const l of lines) {
    const key = String(l.invoice_ref);
    counted.set(key, (counted.get(key) ?? 0) + (l.quantity ?? 0));
  }
  for (const i of rows) i.aligners = counted.get(String(i.ref)) ?? null;
}

export function invoiceRoutes() {
  const r = Router();
  r.use(needsModule('M22'), withScope('invoices'));

  /**
   * A page this invoice can be paid on.
   *
   * Raised by us, not by the payer: the amount is what the invoice says is
   * owed, read here and sent to Razorpay, so there is no step at which a
   * number the payer controls becomes the number we bill. Our own invoice
   * reference goes with it, and Razorpay requires that to be unique — so a
   * second link for the same invoice is refused by Razorpay itself rather
   * than by a check of ours that somebody could forget to write.
   *
   * The link is kept on the invoice so that asking twice hands back the one
   * already issued, and so a partner reading their own invoice can see it
   * without anybody sending it to them.
   */
  /**
   * A payment link for an invoice.
   *
   * Authorised on **read**, not create, and that is the point. This asked
   * for `money:create` until 06-12-2026, which a channel partner does not
   * have — "Channel Partner may only read money" — so the one person who
   * actually owes the money could not raise a link to pay it. The portal
   * chased them with "Pay the invoice" on their own screen and gave them no
   * control to do it with.
   *
   * Asking for a link to settle your own invoice is not creating anything
   * in the money book: it writes no ledger row, raises no invoice, and
   * changes no figure. The money moves when Razorpay says it did, through
   * the webhook, which is where the payment is actually recorded. This is
   * the same shape as `authorizeMove`: an act that belongs to somebody who
   * does not own the book it touches.
   *
   * Scope still does the rest — `req.scoped` means a partner reaches their
   * own invoices and nobody else's.
   */
  r.post('/:ref/pay-link', authorize('money', 'read'), async (req, res, next) => {
    try {
      const gateway = req.app.locals.razorpay;
      if (!gateway?.configured()) {
        return res.status(503).json({ error: 'Razorpay is not set up on this deployment.' });
      }

      const invoice = await req.db.findOne('invoices', req.scoped({ ref: req.params.ref }));
      if (!invoice) return notYours(res);
      if (invoice.pay_link_url) {
        return res.json({ url: invoice.pay_link_url, id: invoice.pay_link_id, already: true });
      }
      if (['paid', 'cancelled'].includes(invoice.state)) {
        return res.status(409).json({ error: `An invoice that is ${invoice.state} cannot be paid.` });
      }
      const owed = (invoice.total_paise ?? 0) - (invoice.paid_paise ?? 0);
      if (owed <= 0) return res.status(409).json({ error: 'Nothing is owed on this invoice.' });

      const partner = await req.db.findOne('partners', { _id: invoice.partner_id });
      const link = await gateway.link({
        ref: invoice.ref,
        amountPaise: owed,
        name: partner?.name,
        email: partner?.email,
        phone: partner?.phone,
      });

      const now = new Date();
      await req.db.update('invoices', { _id: invoice._id }, {
        pay_link_id: link.id,
        pay_link_url: link.url,
        pay_link_at: now,
        updated_at: now,
        updated_by: req.user.id,
      });
      // The amount is in the trail, because a link is a demand for money and
      // what it asked for is the part worth being able to look up later.
      await req.audit('invoice.pay_link', 'invoice', invoice.ref, {
        after: { amount_paise: owed, link_id: link.id },
      });

      res.status(201).json({ url: link.url, id: link.id, amount_paise: owed });
    } catch (e) { next(e); }
  });

  r.get('/', authorize('money', 'read'),
    list({
      filterable: ['state', 'partner_id'],
      with: ['partner'],
      byRef: { partner: { from: 'partners', key: 'partner_id' } },
      sort: { due_date: 1 },
      enrich: withQuantity,
    }));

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
   * There is no route here that raises an invoice.
   *
   * There was one until 06-12-2026: POST /invoices, against an approved
   * plan, pricing the case off a list that charged ₹18,500 for one
   * "aligner". Gaurav set out what is actually sold — one aligner, one
   * arch, ₹700 + GST, bought by the hundred — and under that model a case
   * is never invoiced at all. The partner has already paid for the block;
   * the case draws it down. Invoicing the case as well billed twice for the
   * same trays.
   *
   * So the invoice is raised by the act that sells the aligners, in
   * `routes/credit.js`. One act, one price, one figure. Everything else an
   * invoice does — filing it, sending it, a payment page, a payment, the
   * statement — is still here, because none of that changed.
   */

  /**
   * Filing with the e-invoicing provider.
   *
   * Decision D02 — which provider — has not been taken, so there is nothing
   * to call. Rather than inventing a number, the route accepts one that has
   * been obtained by hand and records who entered it. When the provider is
   * chosen, this is the one place that changes.
   */
  r.post('/:ref/file', authorize('money', 'approve'),
    // Optional since 06-12-2026: e-invoicing does not apply to this billing
    // entity (SETTINGS.einvoicing, which carries the reasoning). A number
    // sent anyway is still kept; the lifecycle guard, not this schema,
    // decides whether one is required, so there is one place to change when
    // turnover crosses the threshold.
    validate(z.object({ einvoice_number: z.string().min(6).optional() })),
    async (req, res, next) => {
      try {
        const found = await req.db.findOne('invoices', req.scoped({ ref: req.params.ref }));
        if (!found) return notYours(res);

        // Only write the field when one was actually given. Writing undefined
        // would wipe a number already on the invoice.
        const updated = req.body.einvoice_number
          ? await req.db.update('invoices', { _id: found._id }, {
            einvoice_number: req.body.einvoice_number,
            updated_at: new Date(),
            updated_by: req.user.id,
          })
          : found;

        const out = move('invoice', updated, 'filed', req.user, {});
        if (!out.ok) {
          return res.status(409).json({ error: out.reason, code: out.code });
        }
        const filed = await req.db.update('invoices', { _id: found._id }, {
          ...out.patch, updated_at: new Date(), updated_by: req.user.id,
        });

        await req.audit('invoice.filed', 'invoice', found.ref, {
          after: req.body.einvoice_number ?? null,
        });
        res.json({
          ...req.redact(filed),
          note: SETTINGS.einvoicing
            ? 'Entered by hand. No e-invoicing provider has been chosen yet (decision D02).'
            : 'Filed as an ordinary GST tax invoice. E-invoicing does not apply to this entity.',
        });
      } catch (e) { next(e); }
    });

  r.post('/:ref/state', authorizeMove('money'),
    validate(z.object({
      to: z.string().min(1),
      reason: z.string().optional(),
      replacement_ref: z.string().optional(),
      // "Nothing replaces this." Deliberate, and recorded: an invoice raised
      // in error has no replacement, and naming one that does not exist is
      // worse than saying so.
      no_replacement: z.boolean().optional(),
    })),
    async (req, res, next) => {
      try {
        const found = await req.db.findOne('invoices', req.scoped({ ref: req.params.ref }));
        if (!found) return notYours(res);

        const out = move('invoice', found, req.body.to, req.user, {
          reason: req.body.reason,
          replacement_ref: req.body.replacement_ref,
          no_replacement: req.body.no_replacement === true,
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
          // Recorded as its own fact, not inferred from an empty field: a
          // blank `replaced_by` on an old row means nobody said, and this
          // means somebody did.
          patch.no_replacement = req.body.no_replacement === true;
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

  /**
   * Razorpay telling us somebody paid.
   *
   * This is the one route in the portal with no session behind it, because
   * the caller is a machine in Mumbai with no login. What stands in for one
   * is the signature: an HMAC of the exact bytes received, keyed with a
   * secret only Razorpay and this portal hold. Anything that fails it is
   * refused before a single field of the body is read, because an unsigned
   * body is not evidence of anything.
   *
   * It is mounted before withScope deliberately — there is no user to build
   * a scope from — and it reads nothing it was given except the payment id.
   * The amount, the invoice and whether the money actually arrived all come
   * from asking Razorpay about that id, so a forged body with a real
   * signature could still only lie about things we go and check.
   *
   * Arriving twice is normal: Razorpay retries until it gets a 2xx, and a
   * retry after a timeout can follow a webhook we did handle. The receipt
   * register is append-only, so a second receipt for one payment can never
   * be taken back — which makes the check for one already written the most
   * important line here, not a nicety.
   */
  r.post('/razorpay/webhook', needsModule('M22'), async (req, res, next) => {
    try {
      const gateway = req.app.locals.razorpay;
      if (!gateway?.configured()) {
        return res.status(503).json({ error: 'Razorpay is not set up on this deployment.' });
      }
      if (!gateway.signed(req.rawBody, req.get('x-razorpay-signature'))) {
        // Deliberately says nothing about why. A caller probing for the
        // difference between a wrong secret and a wrong body learns nothing.
        return res.status(400).json({ error: 'Refused.' });
      }

      const entity = req.body?.payload?.payment?.entity;
      const paymentId = entity?.id;
      if (!paymentId) return res.status(200).json({ ok: true, ignored: 'no payment in this event' });

      // Already receipted? Then say yes and write nothing. Razorpay stops
      // retrying on a 2xx, and the money is already in the register.
      const seen = await req.db.findOne('payments', { method: 'razorpay', reference: paymentId });
      if (seen) return res.json({ ok: true, receipt_ref: seen.receipt_ref, already: true });

      // Razorpay's own account of it, not the body we were handed.
      const paid = await gateway.payment(paymentId);
      if (paid.status !== 'captured') {
        return res.json({ ok: true, ignored: `payment is ${paid.status}` });
      }

      const ref = paid.invoiceRef ?? req.body?.payload?.payment_link?.entity?.reference_id;
      const invoice = ref ? await req.db.findOne('invoices', { ref }) : null;
      if (!invoice) {
        // Money arrived quoting an invoice reference that is not ours.
        //
        // It cannot be receipted: a receipt belongs to a partner, and
        // without the invoice there is no partner to name. Inventing one
        // would put a stranger's money on somebody's statement, which is a
        // worse outcome than not recording it — the money is still sitting
        // in Razorpay where it can be seen and refunded.
        //
        // So it goes in the audit trail, which is the register for "this
        // happened and somebody needs to look". Answered 200 so Razorpay
        // stops retrying something that will never succeed.
        await req.audit('payment.unplaceable', 'payment', paymentId, {
          actor: GATEWAY_ACTOR,
          after: { amount_paise: paid.amountPaise, quoted_invoice: ref ?? null },
        });
        return res.json({ ok: true, ignored: 'no invoice of ours was quoted', placed: false });
      }

      const owed = (invoice.total_paise ?? 0) - (invoice.paid_paise ?? 0);
      const taken = await receiveMoney(req, {
        partner_id: invoice.partner_id,
        method: 'razorpay',
        reference: paymentId,
        amountPaise: paid.amountPaise,
        // Only matched where it is what the invoice is actually owed. A
        // payment for some other amount is money we have, against an
        // invoice we will not silently call settled.
        matchTo: paid.amountPaise === owed ? [invoice.ref] : [],
        actor: GATEWAY_ACTOR,
      });

      res.json({
        ok: true,
        receipt_ref: taken.receiptRef,
        matched: taken.matched.length > 0,
      });
    } catch (e) { next(e); }
  });

  r.use(needsModule('M22'), withScope('payments'));

  r.get('/', authorize('money', 'read'),
    list({
      filterable: ['state', 'partner_id', 'method'],
      with: ['partner'],
      byRef: { partner: { from: 'partners', key: 'partner_id' } },
      sort: { received_at: -1 },
    }));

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
        const taken = await receiveMoney(req, {
          partner_id: req.body.partner_id,
          method: req.body.method,
          reference: req.body.reference ?? null,
          amountPaise: rupeesToPaise(req.body.rupees),
          receivedAt: req.body.received_at,
          matchTo: req.body.matched_to,
          actor: req.user,
        });
        if (taken.error) return res.status(400).json({ error: taken.error });

        await req.audit('payment.receive', 'payment', taken.receiptRef, {
          after: { amount_paise: taken.payment.amount_paise, matched: taken.matched.length },
        });

        res.status(201).json({
          ...req.redact(taken.payment),
          unapplied_paise: taken.unapplied,
          note: taken.unapplied > 0
            ? 'Some of this is unapplied and sits on the partner account.'
            : undefined,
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

      const [{ rows: allLines }, { rows: receipts }] = await Promise.all([
        req.db.find('invoice_lines', { partner_id: req.params.partner_id }, { limit: 5000 }),
        req.db.find('receipts', { partner_id: req.params.partner_id }, { limit: 5000 }),
      ]);

      // A cancelled invoice is not billed.
      //
      // The statement summed every line this partner had, whatever became
      // of the invoice it belonged to — so cancelling an invoice left its
      // money counted against the partner for good, and their closing
      // balance stayed wrong with nothing on screen to explain it.
      //
      // The lines stay where they are: R09 is append-only and a line is the
      // evidence of what was billed on the day. What changes is the
      // reading. The register says this was billed; the invoice says it was
      // withdrawn; the statement is the account, so it follows the
      // withdrawal.
      //
      // Found 06-12-2026, before cancelling two invoices whose lines had
      // been compounded by a re-seed — the cancelling would have fixed the
      // invoice screen and left the statement overstated by ₹1,14,600.
      const { rows: cancelled } = await req.db.find(
        'invoices',
        { partner_id: req.params.partner_id, state: 'cancelled' },
        { limit: 5000 },
      );
      const withdrawn = new Set(cancelled.map((i) => String(i.ref)));
      const lines = allLines.filter((l) => !withdrawn.has(String(l.invoice_ref)));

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
        // Aligners, not a case. A block is bought against the account and
        // spent across however many cases follow, so a statement line that
        // named one would be naming the wrong thing — and a block line
        // names none at all.
        byInvoice[l.invoice_ref] ??= { ref: l.invoice_ref, at: l.at, amount_paise: 0, aligners: 0 };
        byInvoice[l.invoice_ref].aligners += l.quantity ?? 0;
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
