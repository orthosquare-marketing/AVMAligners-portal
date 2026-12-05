// Aligner credit.
//
// A partner buys a block of aligners and draws sets against it. Two routes
// here: read the block, and sell one. The third act — spending it — is not
// here, because spending happens when a partner releases sets on a case, and
// that belongs with the case.
//
// There is no route that edits or deletes a row, and there could not be: R13
// is append-only at the model and the database user holds no update rights on
// the register database. A mistake is a second row with a reason.
//
// The balance is never stored. Every answer below counts it from the rows,
// which is the only way it cannot be wrong.

import { Router } from 'express';
import { z } from 'zod';

import {
  makeRef, seqKey, balanceOf, CREDIT_KINDS, NEEDS_REASON,
} from '@avm/core';
import { authorize, withScope, needsModule, notYours } from '../middleware.js';

const validate = (schema) => (req, res, next) => {
  const r = schema.safeParse(req.body);
  if (!r.success) return next(r.error);
  req.body = r.data;
  next();
};

// Every kind except `consumed`. Aligners are spent by releasing sets on a
// case, never by keying a debit in here: a debit with no case behind it is a
// figure nobody can explain to the partner who paid for it.
const SELLABLE = Object.keys(CREDIT_KINDS).filter((k) => k !== 'consumed');

const newRow = z.object({
  partner_ref: z.string().min(1),
  kind: z.enum(SELLABLE),
  aligners: z.number().int().min(1).max(100000),
  // Rupees in, paise stored — the house rule everywhere money is typed.
  // Per aligner, not for the block: the rate is what was negotiated and the
  // total is arithmetic, so storing the rate keeps the one that was agreed.
  rate_rupees: z.number().min(0).optional(),
  invoice_ref: z.string().optional(),
  reason: z.string().min(5).optional(),
});

/**
 * How many aligners this partner has, and the rows behind the figure.
 *
 * Both, always. A balance with no rows under it is a number a partner is
 * asked to take on trust, and the first time it disagrees with their own
 * count there is nothing to look at together.
 */
async function blockOf(req, partnerId) {
  // Scoped, so a partner reading this reaches only its own block and a
  // factory role reaches none at all.
  const { rows } = await req.db.find(
    'aligner_credits',
    req.scoped({ partner_id: String(partnerId) }),
    { sort: { at: -1 }, limit: 5000 },
  );
  return { ...balanceOf(rows), rows };
}

export function creditRoutes() {
  const r = Router();

  r.use(needsModule('M26'), withScope('aligner_credits'));

  /**
   * The block, by partner reference.
   *
   * Keyed on the partner's reference rather than its id, like every other
   * screen: a person reads CP-0007 aloud and never sees the id underneath.
   */
  r.get('/:partner_ref',
    authorize('money', 'read'),
    async (req, res, next) => {
      try {
        // Partners are a different collection from the one this router
        // scoped, so the fragment for that one is asked for by name.
        const partner = await req.db.findOne(
          'partners',
          req.scopedFor('partners', { ref: req.params.partner_ref }),
        );
        if (!partner) return notYours(res);

        const block = await blockOf(req, partner._id);

        res.json({
          partner_ref: partner.ref,
          partner_name: partner.name,
          balance: block.balance,
          bought: block.added,
          spent: block.removed,
          rows: block.rows.map((x) => req.redact(x)),
        });
      } catch (e) { next(e); }
    });

  /**
   * Selling a block, or correcting one.
   *
   * Accounts and Admin only — the grid says Full on money for both and
   * nobody else has it. A partner reads its own block and cannot add to it,
   * which is the point: aligners arrive when the money has.
   */
  r.post('/',
    authorize('money', 'create'),
    validate(newRow),
    async (req, res, next) => {
      try {
        const { kind, aligners, reason } = req.body;

        if (NEEDS_REASON.includes(kind) && !reason) {
          return res.status(400).json({
            error: `A ${kind} row changes what a partner is owed, so it needs a reason.`,
          });
        }

        const partner = await req.db.findOne(
          'partners',
          req.scopedFor('partners', { ref: req.body.partner_ref }),
        );
        if (!partner) return notYours(res);

        // Taking aligners away cannot take an account below nothing. A
        // negative block would make every later release refuse with a
        // shortfall nobody could explain, so it is refused here instead,
        // where the person doing it is still looking at the screen.
        if (kind === 'written_off') {
          const { balance } = await blockOf(req, partner._id);
          if (aligners > balance) {
            return res.status(409).json({
              code: 'GUARD',
              error: `This account has ${balance} aligner${balance === 1 ? '' : 's'}; `
                + `${aligners} cannot be written off.`,
            });
          }
        }

        if (req.body.invoice_ref) {
          const inv = await req.db.findOne('invoices', {
            ref: req.body.invoice_ref, partner_id: String(partner._id),
          });
          if (!inv) {
            return res.status(400).json({
              error: `No invoice ${req.body.invoice_ref} on this partner's account.`,
            });
          }
        }

        const now = new Date();
        const seq = await req.db.nextSeq(seqKey('aligner_credit', now));
        const creditRef = makeRef('aligner_credit', seq, { date: now });

        const row = await req.db.insert('aligner_credits', {
          at: now,
          credit_ref: creditRef,
          partner_id: String(partner._id),
          kind,
          aligners,
          rate_paise: req.body.rate_rupees === undefined
            ? null
            : Math.round(req.body.rate_rupees * 100),
          invoice_ref: req.body.invoice_ref ?? null,
          case_ref: null,
          arch: null,
          set_from: null,
          set_to: null,
          reason: reason ?? null,
          actor_id: req.user.id,
          actor_role: req.user.role,
          actor_name: req.user.name,
          created_by: req.user.id,
          release: req.release,
        });

        await req.audit(`credit.${kind}`, 'partner', partner.ref, {
          after: {
            credit_ref: creditRef, kind, aligners,
            invoice_ref: req.body.invoice_ref ?? null,
          },
          reason: reason ?? null,
        });

        const after = await blockOf(req, partner._id);
        res.status(201).json({ row: req.redact(row), balance: after.balance });
      } catch (e) { next(e); }
    });

  return r;
}
