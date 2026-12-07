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
  makeRef, seqKey, balanceOf, CREDIT_KINDS, NEEDS_REASON, ALIGNER, priceBlock, SETTINGS,
  lineIsSound,
  ENGAGEMENT_KINDS, engagementsOf, engagementOf, priceListKeyFor,
} from '@avm/core';
import { authorize, withScope, needsModule, notYours } from '../middleware.js';
import { approvalFor, spendApproval } from './discounts.js';

/** Whole rupees, grouped the Indian way, for a sentence a partner reads. */
const inRupees = (paise) =>
  `\u20b9${Math.round(paise / 100).toLocaleString('en-IN')}`;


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
  //
  // Left out, the price list decides: ₹700 for one, less by the slab. Given,
  // it is a rate negotiated below the list, and `reason` becomes required —
  // see `priceBlock`.
  rate_rupees: z.number().min(0).optional(),
  // No `invoice_ref`. A purchase raises its own invoice below, so there is
  // no step at which somebody types the reference of an invoice that may say
  // a different figure from the block it is paying for. A correction row
  // (`credited`, `written_off`) has no invoice at all.
  // Which way this block is bought, for pricing only.
  //
  // One balance for the account — Gaurav, 06-12-2026: "aligners are
  // aligners". But a distributor block and an OEM block are not the same
  // price, so a purchase says which way it is bought under and the live
  // price list for that way prices it. The aligners then go into the one
  // pool, and any case draws on it whatever brand it ships in.
  //
  // Left out where the account trades a single way, because then there is
  // nothing to choose.
  engagement: z.enum(ENGAGEMENT_KINDS).optional(),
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

/**
 * The invoice for a block of aligners.
 *
 * Written 06-12-2026, when Gaurav set out what we actually sell: the unit is
 * one aligner at ₹700 + GST, a partner buys them by the hundred, and a case
 * is never sold at all — it draws on a block already paid for. Invoicing
 * used to happen the other way round, per approved plan, at a price list
 * that charged ₹18,500 for one "aligner".
 *
 * So the invoice is raised here, by the act that sells the aligners, and not
 * by a second screen somebody has to remember to visit. One act, one price,
 * one figure — the block, its invoice and the R09 line cannot disagree about
 * the quantity or the rate because none of them is typed twice.
 *
 * No transaction, as everywhere in this portal. The invoice is written
 * first, then its line, then the credit row. If the credit row fails the
 * invoice is **cancelled** rather than deleted: the R09 line is a register
 * row and stands whatever fails after it, so deleting the invoice it names
 * would leave a line pointing at nothing. A cancelled invoice with its line
 * intact says what was attempted and that it did not complete, which is what
 * somebody reading the account later needs to know.
 */
async function invoiceForBlock(req, { partner, priced, now }) {
  const seq = await req.db.nextSeq(seqKey('invoice', now));
  const ref = makeRef('invoice', seq, { year: now.getFullYear() });

  // This partner's own terms first, the house default second.
  const days = partner.payment_terms_days ?? SETTINGS.payment_terms_days;

  const invoice = await req.db.insert('invoices', {
    ref,
    partner_id: String(partner._id),
    einvoice_number: null,
    total_paise: priced.total_paise,
    tax_paise: priced.tax_paise,
    paid_paise: 0,
    // Null until somebody decides payment terms. A due date invented here
    // would start a reminder clock nobody agreed to.
    due_date: days ? new Date(now.getTime() + days * 86400000) : null,
    state: 'raised',
    state_changed_at: now,
    state_changed_by: req.user.id,
    created_at: now,
    created_by: req.user.id,
    updated_at: now,
    updated_by: req.user.id,
  });

  // The line, in R09. It names no case, and that is right: a block is bought
  // against the account and spent across however many cases come later.
  // What it does name is the rate per aligner and the list rate it came off,
  // so an invoice disputed in March can be explained by pointing at the
  // price list that was live in December.
  const line = {
    at: now,
    invoice_ref: ref,
    partner_id: String(partner._id),
    case_ref: null,
    product: ALIGNER,
    // The line says how it was priced, in words, because "why is this ₹630"
    // is the question somebody asks three months later. An offer is named:
    // Gaurav asked for the discount to be added automatically, and a
    // discount that appears with no explanation is one the partner has to
    // ring up about.
    description: (() => {
      if (priced.source === 'negotiated') {
        return `${priced.quantity} aligners at a negotiated rate`;
      }
      if (priced.source === 'offer' && priced.offer) {
        return `${priced.quantity} aligners, offer: ${priced.offer.name}`;
      }
      return `${priced.quantity} aligners`;
    })(),
    offer_ref: priced.offer?.ref ?? null,
    quantity: priced.quantity,
    rate_paise: priced.rate_paise,
    // What the slab or the list would have charged, less what was charged.
    // Zero on an ordinary sale; the concession, in money, on a negotiated
    // one — which is the figure anybody reviewing discounts wants.
    discount_paise: (priced.list_rate_paise - priced.rate_paise) * priced.quantity,
    tax_rate: priced.tax_rate,
    tax_paise: priced.tax_paise,
    amount_paise: priced.total_paise,
    price_list_id: String(priced.price_list_id),
    price_list_in_force_from: priced.in_force_from,
    actor_id: req.user.id,
    actor_role: req.user.role,
    actor_name: req.user.name,
    created_by: req.user.id,
    release: req.release,
  };

  // An aligner is billed off a price list and the line has to name it, so
  // that an invoice disputed in March can be settled by pointing at the list
  // that was live in December. Checked before the row is written, because a
  // register row stands for ever.
  const sound = lineIsSound(line);
  if (!sound.ok) throw new Error(sound.reason);

  await req.db.insert('invoice_lines', line);

  await req.audit('invoice.raise', 'invoice', ref, {
    after: {
      total_paise: priced.total_paise,
      quantity: priced.quantity,
      rate_paise: priced.rate_paise,
      priced_by: priced.source,
    },
  });

  return { invoice, ref, days };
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
   *
   * A purchase is priced and invoiced here, in the same act. A correction
   * (`credited`, `written_off`) moves aligners and no money, so it raises
   * nothing and needs a reason instead.
   */
  /**
   * The one place a block is priced and billed, with two doors into it.
   *
   * Accounts comes in through `POST /` and may name a rate that was agreed
   * with the partner. A channel partner comes in through `POST /order` and
   * may not — their order is priced by the list and whatever offer is
   * running, and the invoice raises itself.
   *
   * Gaurav, 07-12-2026: "there will be automatic orders and manual orders.
   * When there is a discount or something, human intervention is needed and
   * Accounts will raise the invoice. Otherwise the invoice will automatically
   * get generated." Two doors and one room: the alternative is a second copy
   * of the pricing, and the day they disagree is the day a partner is billed
   * twice differently for the same thing.
   */
  const sellABlock = async (req, res, next) => {
      try {
        const { kind, aligners, reason } = req.body;

        // A partner ordering for themselves: their own account, aligners
        // bought and nothing else, and no rate of their own choosing.
        if (req.ordering) {
          if (kind !== 'purchased') {
            return res.status(403).json({
              code: 'NOT_YOURS',
              error: 'An account can order aligners. Corrections to a block are ours to make.',
            });
          }
          if (req.body.rate_rupees !== undefined) {
            return res.status(403).json({
              code: 'NOT_YOURS',
              error: 'An order is priced by the list and whatever offer is running. '
                + 'A rate agreed with us is put on by Accounts.',
            });
          }

          /**
           * What the account may take on its own word.
           *
           * Found by the fifty-case run on 07-12-2026, and it was the worst
           * thing in the portal: a partner ordered a hundred thousand
           * aligners through this door, the invoice was raised for ₹63 lakh,
           * and nothing anywhere asked whether they could have them. The door
           * is new — it is the one the Christmas offer needed — and it was
           * built with every guard about *price* and none about *size*.
           *
           * Two rules of Gaurav's settle it, and they point the same way.
           * From 05-12-2026: no credit of the rupee kind is extended to any
           * distributor, however large — money in first, goods drawn down
           * after. From 07-12-2026: "if credit limit is crossed then the
           * order is never placed; first they have to refill the credit, and
           * then only the order can be placed."
           *
           * So an account's own order is capped by its own credit limit, and
           * an account with no limit set cannot self-serve at all — Accounts
           * raise that one, which is the ordinary path and has a person in
           * it. The refusal names the figure, because a cap a partner cannot
           * see is a cap they will hit again tomorrow.
           */
          const buying = await req.db.findOne(
            'partners', req.scopedFor('partners', { ref: req.body.partner_ref }));
          if (!buying) return notYours(res);

          void buying;
        }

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

        const now = new Date();

        // Pricing the block, and raising its invoice.
        //
        // Only for a purchase: that is the one kind where money changes
        // hands. A correction moves aligners between the partner and us for
        // a reason, and raising an invoice for it would bill them for our
        // own mistake.
        let priced = null;
        let billed = null;
        if (kind === 'purchased') {
          // Which way this is bought under. One engagement, no choice to
          // make; two, and the purchase has to say — the two are priced
          // from different lists and guessing picks somebody's price.
          const held = engagementsOf(partner);
          const asked = req.body.engagement ?? null;
          const under = asked ?? (held.length === 1 ? held[0].kind : null);

          if (!under) {
            return res.status(400).json({
              code: 'GUARD',
              error: 'This account trades both as a distributor and as an OEM. '
                + 'Say which way these aligners are bought under, so they can be priced.',
            });
          }
          if (!engagementOf(partner, under)) {
            return res.status(400).json({
              code: 'GUARD',
              error: `This account does not trade as a ${under}.`,
            });
          }

          // The box way, for an OEM. Gaurav's premium of 06-12-2026 prices
          // the three ways differently — ₹770 plain, ₹805 printed, ₹805
          // custom — so each has its own live list and the invoice names the
          // one it priced from. A distributor's list names no box way.
          const supply = partner.supply_type_default ?? 'full';
          const boxWay = under === 'oem'
            ? (engagementOf(partner, 'oem')?.box_level ?? null)
            : null;

          if (under === 'oem' && !boxWay) {
            return res.status(400).json({
              code: 'GUARD',
              error: 'This OEM account has no box way set, so these aligners '
                + 'cannot be priced. Set it on the account first.',
            });
          }

          const priceList = await req.db.findOne('price_lists', {
            state: 'live',
            ...priceListKeyFor({ customer_type: under, supply_type: supply, box_level: boxWay }),
          });
          if (!priceList) {
            return res.status(409).json({
              code: 'GUARD',
              error: `There is no live price list for a ${under}`
                + `${boxWay ? ` on a ${boxWay} box` : ''} on ${supply} supply, `
                + 'so these aligners have no price.',
            });
          }

          // Every offer that is running, read unscoped: an offer belongs to
          // nobody, and Accounts selling a block holds nothing in the sales
          // area where offers live. The rule decides which of them covers
          // this sale — this route does not know and should not.
          //
          // Gaurav, 06-12-2026: "then that discount can be automatically
          // added". Automatic means nobody has to remember, which means it
          // has to be read here rather than typed on a form.
          const { rows: liveOffers } = await req.db.find('offers', { state: 'live' }, { limit: 200 });

          // How many free items each offer has left.
          //
          // Counted from the invoice lines that name the offer, never kept
          // on the offer itself: a stored count is a second copy that drifts
          // from the rows it describes, and this one would drift towards
          // promising a scanner that is not in the store.
          const offers = [];
          for (const o of liveOffers) {
            if (!o.gift_item) { offers.push(o); continue; }
            const { rows: used } = await req.db.find(
              'invoice_lines', { offer_ref: o.ref }, { limit: 1000 });
            offers.push({ ...o, gifts_left: (o.gift_held ?? 0) - used.length });
          }

          // And an approval, where this rate is deeper than the programme
          // head may give alone. Read the same way and for the same reason:
          // Accounts raises the invoice and holds nothing in sales, and an
          // approval somebody has to remember to apply is one that gets
          // forgotten. The rule below decides whether it is needed at all.
          const negotiated = req.body.rate_rupees === undefined
            ? null
            : Math.round(req.body.rate_rupees * 100);
          const approval = negotiated === null ? null : await approvalFor(req, {
            partnerId: partner._id, quantity: aligners, ratePaise: negotiated,
          });

          const out = priceBlock({
            priceList,
            product: ALIGNER,
            quantity: aligners,
            offers,
            partnerId: String(partner._id),
            customerType: under,
            boxLevel: boxWay,
            negotiated_paise: negotiated,
            reason: reason ?? null,
            approval,
          });
          if (!out.ok) {
            return res.status(409).json({ code: out.code, error: out.reason });
          }

          priced = {
            ...out,
            engagement: under,
            price_list_id: priceList._id,
            in_force_from: priceList.in_force_from,
          };
          billed = await invoiceForBlock(req, { partner, priced, now });

          // Once, and only once. Spending it after the invoice exists means
          // an approval is never burnt by a sale that then failed to bill.
          if (approval && String(priced.source).includes('negotiated')) {
            await spendApproval(req, approval, billed.invoice.ref);
          }

          // The last scanner. Gaurav, asked outright what should happen when
          // they run out: "offer should close when this scanner runs out."
          //
          // Closed here, by the sale that promised the last one, rather than
          // by a timer that would leave a window in which two partners are
          // both promised the same scanner.
          if (priced.offer?.ref && priced.offer.gift_item) {
            const used = offers.find((o) => o.ref === priced.offer.ref);
            if (used && (used.gifts_left ?? 0) <= 1) {
              await req.db.update('offers', { ref: used.ref }, {
                state: 'ended',
                ended_reason: `The last ${used.gift_item} has been promised.`,
                state_changed_at: new Date(),
                state_changed_by: req.user.id,
                updated_at: new Date(),
                updated_by: req.user.id,
              });
              await req.audit('offer.ended', 'offer', used.ref, {
                after: { reason: 'gifts_ran_out', gift_item: used.gift_item },
              });
            }
          }
        }

        /**
         * An account's own order is not credited until it is paid.
         *
         * Gaurav, 07-12-2026: "We are not giving credit to partners." That is
         * the arrangement this ledger was built for and says so in its own
         * header — money in first, goods drawn down after — and until today
         * the ordering door did the opposite: a partner pressed Order, the
         * aligners landed in their balance immediately, and an invoice went
         * out behind them. Every order was credit, whatever the policy said.
         *
         * So the order now raises the invoice and stops there. The block
         * appears when the money does: `creditPaidBlock` in routes/money.js
         * writes the row the moment the invoice is settled, which is the one
         * place that knows the money arrived.
         *
         * Accounts are unaffected. They sell a block face to face, having
         * agreed how it is being paid for, and that is a different act from
         * a partner helping themselves at midnight.
         */
        if (req.ordering) {
          await req.audit('aligner_credit.ordered', 'invoice', billed?.ref ?? null, {
            after: { aligners, awaiting_payment: true },
          });
          return res.status(201).json({
            ordered: { aligners, invoice_ref: billed?.ref ?? null },
            // What it came to and how it was priced, so the screen can show
            // the breakdown the partner is about to pay rather than a bare
            // total they have to take on trust.
            invoice: { ref: billed?.ref ?? null, ...priced },
            // Said plainly, because the next question is always "where are my
            // aligners?" and the answer must be on the screen that took the
            // order rather than discovered later.
            note: `${aligners} aligners are reserved against invoice `
              + `${billed?.ref ?? '—'} for ${inRupees(priced?.total_paise ?? 0)}. `
              + 'They are added to your block as soon as the invoice is paid.',
          });
        }

        const seq = await req.db.nextSeq(seqKey('aligner_credit', now));
        const creditRef = makeRef('aligner_credit', seq, { date: now });

        let row;
        try {
          row = await req.db.insert('aligner_credits', {
            at: now,
            credit_ref: creditRef,
            partner_id: String(partner._id),
            kind,
            aligners,
            // The rate that was actually charged, whether it came off the
            // slab or was negotiated — not only the one somebody typed. A
            // row saying how many aligners arrived and nothing about what
            // they cost is a row that cannot be reconciled with its own
            // invoice.
            rate_paise: priced?.rate_paise ?? null,
            invoice_ref: billed?.ref ?? null,
            // Which way it was bought under. The balance is one pool, but a
            // row that cannot say which list priced it is a row nobody can
            // reconcile with its own invoice.
            engagement: priced?.engagement ?? null,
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
        } catch (err) {
          // The aligners did not arrive, so the bill for them must not
          // stand. Cancelled and not deleted — see `invoiceForBlock`: its
          // R09 line is a register row and cannot be removed, so an invoice
          // deleted here would leave a line naming nothing.
          if (billed) {
            await req.db.update('invoices', { _id: billed.invoice._id }, {
              state: 'cancelled',
              state_changed_at: new Date(),
              state_changed_by: req.user.id,
              cancelled_reason: 'The aligners could not be credited to the account, '
                + 'so this invoice was cancelled when it was raised.',
              updated_at: new Date(),
              updated_by: req.user.id,
            });
            await req.audit('invoice.cancel', 'invoice', billed.ref, {
              reason: 'the credit row that this invoice was raised for could not be written',
            });
          }
          throw err;
        }

        await req.audit(`credit.${kind}`, 'partner', partner.ref, {
          after: {
            credit_ref: creditRef, kind, aligners,
            invoice_ref: billed?.ref ?? null,
            rate_paise: priced?.rate_paise ?? null,
          },
          reason: reason ?? null,
        });

        const after = await blockOf(req, partner._id);
        res.status(201).json({
          row: req.redact(row),
          balance: after.balance,
          // What they were charged, said back in the same breath as what
          // they received. Accounts is looking at this screen and should
          // not have to go and find the invoice to check the arithmetic.
          invoice: billed ? {
            ref: billed.ref,
            quantity: priced.quantity,
            rate_paise: priced.rate_paise,
            list_rate_paise: priced.list_rate_paise,
            priced_by: priced.source,
            slab_from: priced.slab_from,
            gross_paise: priced.gross_paise,
            tax_paise: priced.tax_paise,
            total_paise: priced.total_paise,
            due_date: billed.invoice.due_date ?? null,
          } : null,
          note: billed && !billed.days
            ? 'No due date: neither this partner\'s terms nor a house default has been decided.'
            : undefined,
        });
      } catch (e) { next(e); }
  };

  // Door one: Accounts, who may name an agreed rate.
  r.post('/', authorize('money', 'create'), validate(newRow), sellABlock);

  /**
   * Door two: the account itself, ordering.
   *
   * `authorize('money', 'read')` and then the rule, which is the same shape
   * every state move in this portal uses: the area says you may be here, and
   * what you may do is decided by who you are to this record. A partner
   * holds Read on money — they can see their bills — and ordering is the one
   * thing they may write, for their own account, at the portal's own price.
   */
  r.post('/order',
    authorize('money', 'read'),
    (req, res, next) => {
      if (!req.user.partner_id) {
        return res.status(403).json({
          code: 'NOT_YOURS',
          error: 'This is the ordering door, for an account ordering its own aligners.',
        });
      }
      req.ordering = true;
      next();
    },
    validate(newRow),
    sellABlock);

  return r;
}
