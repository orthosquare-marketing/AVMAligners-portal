// M31 · Discounts deeper than the programme head may give.
//
// Gaurav's case, 07-12-2026: a channel partner orders three or four hundred
// aligners in one go and asks for a special rate. Namrata may give up to
// `SETTINGS.discount_limit_sales_head` on her own word; past that she asks
// Management, Management says go ahead, and only then can Accounts bill it.
//
// Three roles and one record. She raises it with the rate the partner asked
// for and why. Management answers — a yes needs no sentence, a no does.
// Accounts never touches this screen: the sale reads the approval itself,
// the way it already reads running offers, because an approval nobody has to
// remember to apply is the only kind that gets applied.

import { Router } from 'express';
import { z } from 'zod';

import { makeRef, seqKey, SETTINGS } from '@avm/core';
import { authorize, authorizeMove, withScope, needsModule, notYours } from '../middleware.js';
import { list, changeState } from '../handlers.js';

const validate = (schema) => (req, res, next) => {
  const r = schema.safeParse(req.body);
  if (!r.success) return next(r.error);
  req.body = r.data;
  next();
};

/**
 * An approval that covers this sale, or null.
 *
 * Read unscoped and by the rule rather than by the person, exactly as the
 * running offers beside it are: Accounts raises the invoice and holds
 * nothing at all in the sales area where this record lives. What keeps it
 * honest is that the only approval it will take is one approved by
 * Management, for this partner, at or below the rate being charged, for at
 * least this many aligners, and not already spent on another invoice.
 */
export async function approvalFor(req, { partnerId, quantity, ratePaise }) {
  const { rows } = await req.db.find('discount_requests', {
    partner_id: String(partnerId),
    state: 'approved',
    spent_on_ref: null,
  }, { limit: 50, sort: { created_at: 1 } });

  return rows.find((a) => Number(a.rate_paise) <= Number(ratePaise)
    && Number(a.quantity) >= Number(quantity)) ?? null;
}

/** Say an approval has been used, so it cannot be used again. */
export async function spendApproval(req, approval, invoiceRef) {
  if (!approval) return;
  await req.db.update('discount_requests', { _id: approval._id }, {
    spent_on_ref: invoiceRef,
    updated_at: new Date(),
    updated_by: req.user.id,
  });
  await req.audit('discount_request.spent', 'discount_request', approval.ref, {
    after: { invoice_ref: invoiceRef },
  });
}

export function discountRoutes() {
  const r = Router();
  r.use(needsModule('M31'), withScope('discount_requests'));

  r.get('/', authorize('sales', 'read'),
    list({
      filterable: ['state'],
      with: ['partner'],
      byRef: { partner: { from: 'partners', key: 'partner_id' } },
      sort: { created_at: -1 },
    }));

  /**
   * Asking for one.
   *
   * The rate asked for is a rupee figure on the form, because that is what
   * was said on the phone, and paise everywhere after. The list rate is
   * taken here rather than typed: it is what the partner would otherwise be
   * charged, and the person asking should not be the one who says what they
   * are asking off.
   */
  r.post('/', authorize('sales', 'create'),
    validate(z.object({
      partner_ref: z.string().min(2),
      quantity: z.number().int().min(1),
      rate_rupees: z.number().nonnegative(),
      list_rate_rupees: z.number().nonnegative(),
      reason: z.string().min(10).max(1000),
    })),
    async (req, res, next) => {
      try {
        const partner = await req.db.findOne(
          'partners', req.scopedFor('partners', { ref: req.body.partner_ref }));
        if (!partner) return notYours(res);

        const rate = Math.round(req.body.rate_rupees * 100);
        const listRate = Math.round(req.body.list_rate_rupees * 100);
        if (rate > listRate) {
          return res.status(400).json({
            error: 'The rate asked for is higher than the one on the list. '
              + 'There is nothing to approve.',
          });
        }
        // Nothing to ask for inside her own limit: she gives it herself, and
        // a record saying Management approved what she could have done alone
        // makes the trail say something untrue.
        const floor = Math.ceil(listRate * (1 - SETTINGS.discount_limit_sales_head));
        if (rate >= floor) {
          const pct = Math.round(SETTINGS.discount_limit_sales_head * 100);
          return res.status(400).json({
            error: `This is within the ${pct}% you may give yourself. `
              + 'Take it on the sale rather than asking for it.',
            code: 'WITHIN_LIMIT',
          });
        }

        const now = new Date();
        const seq = await req.db.nextSeq(seqKey('discount_request', now));
        const made = await req.db.insert('discount_requests', {
          ref: makeRef('discount_request', seq, { year: now.getFullYear() }),
          partner_id: String(partner._id),
          quantity: req.body.quantity,
          rate_paise: rate,
          list_rate_paise: listRate,
          reason: req.body.reason.trim(),
          asked_by: req.user.id,
          decided_by: null,
          decided_at: null,
          spent_on_ref: null,
          state: 'asked',
          state_changed_at: now,
          state_changed_by: req.user.id,
          created_at: now,
          created_by: req.user.id,
        });

        await req.audit('discount_request.create', 'discount_request', made.ref, {
          after: {
            partner: partner.ref,
            quantity: made.quantity,
            rate_paise: made.rate_paise,
            list_rate_paise: made.list_rate_paise,
          },
        });

        res.status(201).json(req.redact(made));
      } catch (e) { next(e); }
    });

  /**
   * Answering it.
   *
   * `authorizeMove` asks for read on this record's own area and lets the
   * lifecycle's `by` list decide who may move it — Management, who hold read
   * on sales and not write. That is the one exception CLAUDE.md names, and
   * this is exactly what it is for: a record walks through the business and
   * the people who move it along rarely own its book.
   */
  r.post('/:ref/state', authorizeMove('sales'),
    validate(z.object({ to: z.string().min(2), reason: z.string().max(1000).nullish() })),
    changeState({
      entity: 'discount_request',
      context: async (req) => ({
        decided_by: req.user.id,
      }),
    }));

  return r;
}
