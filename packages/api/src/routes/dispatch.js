// Boxes, packing and consignments.
//
// Where our custody ends. A box leaves the building with a photograph of what
// went into it and a waybill, and from that moment the record of where it is
// comes from the courier rather than from us — which is why tracking events
// are a register and not a field. The same consignment collects many of them,
// and none may overwrite the last.

import { Router } from 'express';
import { z } from 'zod';

import {
  move, nextStates, makeRef, SETTINGS, seqKey, needsBrandKit, engagementOfDentist,
  engagementsOf, perBoxLine, freightFor, freightLine,
} from '@avm/core';
import { authorize, authorizeMove, withScope, needsModule, notYours } from '../middleware.js';
import { list } from '../handlers.js';
import { invoiceForCharges } from '../charges-invoice.js';

/**
 * Bill the branding on a box that has just gone.
 *
 * Everything it needs comes off the box: the account that owns it and the
 * chair the case came from, because the chair is what decides the brand.
 *
 * It reads them unscoped, which is the one place in this file that does.
 * Scope answers "may this person see this record", and the person here is a
 * dispatcher, who holds nothing in the partners area and never will — they
 * hand boxes to couriers. Reading through their scope found nothing and so
 * charged nothing, silently, which is how a charge comes to be built,
 * tested and never raised. The billing is the portal's own act, not theirs:
 * nothing read here reaches the response, and what it writes is an invoice
 * against the account that owns the box.
 *
 * It never throws. A box has left the building; a billing failure must not
 * turn that into an error the dispatcher sees and retries, because retrying
 * a hand-over is how a second consignment gets created for one box. The
 * failure is written to the audit trail, where somebody can find it and
 * raise the charge by hand.
 */
async function chargeForBranding(req, box) {
  try {
    const partner = await req.db.findOne('partners', { _id: String(box.partner_id) });
    if (!partner) return;

    // The chair, through the case. A box with no case behind it — none
    // exists today — is left alone rather than charged at the account's
    // level, because at the account's level the question has no answer.
    const kase = box.case_id
      ? await req.db.findOne('cases', { _id: String(box.case_id) })
      : null;
    const dentist = kase?.dentist_id
      ? await req.db.findOne('dentists', { _id: String(kase.dentist_id) })
      : null;

    const line = perBoxLine(partner, dentist, box.packaging_type);
    if (!line) return;

    await invoiceForCharges(req, {
      partner, lines: [line], caseRef: kase?.ref ?? null,
    });
  } catch (err) {
    await req.audit('invoice.failed', 'box', box.ref, {
      after: { for: 'brand_box', why: err.message },
    });
  }
}

/**
 * What is in a box, in money, for the freight rule.
 *
 * Gaurav, 06-12-2026: we bear the courier cost at ₹5,000 or more and the
 * partner pays the actual cost below it, so a consignment has to carry a
 * value before anybody can say which half it is in.
 *
 * Counted from the rows that exist: the aligners drawn against this case,
 * at the rate the partner actually paid for its block. Not from a price
 * list, because the list may have moved since they bought; what the box is
 * worth to them is what they paid.
 *
 * Read unscoped, deliberately. A dispatcher holds nothing in the money area,
 * so `scopeFor` denies them the credit register outright — and this is the
 * portal working out its own figure, not that person reading a partner's
 * ledger. The same reasoning as the branding charge above, and the same trap:
 * written `req.scopedFor('aligner_credits', …)` it returns no rows at all,
 * every consignment gets no value, and we quietly bear the freight on every
 * parcel we send, for ever, with nothing on any screen to say so. I put that
 * version back and three of the tests below failed, which is how I know they
 * are worth having.
 *
 * (Note for whoever reads this next: `req.scoped(…)` here would *not* catch
 * it. This router is scoped to consignments, so that call applies the
 * consignment fragment to a credit-register query — which matches everything
 * and looks like it works. The dangerous mistake is the one that reads as
 * more careful.)
 *
 * Returns null where it cannot be worked out. A box must never be held at
 * the loading bay over a billing question.
 */
async function goodsValueOf(req, box) {
  try {
    const kase = box.case_id
      ? await req.db.findOne('cases', { _id: String(box.case_id) })
      : null;
    if (!kase?.ref) return null;

    const { rows } = await req.db.find('aligner_credits', {
      partner_id: String(box.partner_id),
    }, { limit: 500 });
    if (!rows.length) return null;

    const drawn = rows
      .filter((r) => r.kind === 'consumed' && r.case_ref === kase.ref)
      .reduce((n, r) => n + (r.aligners ?? 0), 0);
    if (!drawn) return null;

    // The rate on their latest purchase. A partner who has bought twice at
    // two prices has their newer one used, which is the one they would
    // recognise on a current bill.
    const bought = rows
      .filter((r) => r.kind === 'purchased' && r.rate_paise)
      .sort((x, y) => new Date(y.at) - new Date(x.at));
    if (!bought.length) return null;

    return drawn * bought[0].rate_paise;
  } catch {
    return null;
  }
}

const validate = (schema) => (req, res, next) => {
  const r = schema.safeParse(req.body);
  if (!r.success) return next(r.error);
  req.body = r.data;
  next();
};

// ---------------------------------------------------------------------------
// M20 · Boxes and packing
// ---------------------------------------------------------------------------

export function boxRoutes() {
  const r = Router();
  r.use(needsModule('M20'), withScope('boxes'));

  r.get('/', authorize('dispatch', 'read'),
    list({
      filterable: ['state', 'partner_id'],
      with: ['case', 'partner'],
      byRef: { case: { from: 'cases', key: 'case_id' } },
      sort: { updated_at: -1 },
    }));

  /**
   * One box, and what can be done with it next — including what cannot, and
   * why.
   *
   * 07-12-2026. The box panel drew its closing move from the lifecycle and
   * two conditions it checked for itself: is there a photograph, is there a
   * waybill. The third condition — quality has to have passed every set in
   * the box — it had no way of knowing, so the button was drawn, pressed,
   * and refused with a 409. The portal's own rule is that a control the
   * server would refuse is disabled with the reason beside it.
   *
   * The reason the screen could not know is that the answer is not on the
   * box: it is counted from the quality results and the photographs that
   * exist, the same way the state route counts them. So the server works it
   * out once, with the same guards and the same context, and the screen
   * draws what it is told. Three conditions today, and any guard added
   * tomorrow arrives on the screen without the screen being touched.
   */
  r.get('/:ref', authorize('dispatch', 'read'), async (req, res, next) => {
    try {
      const found = await req.db.findOne('boxes', req.scoped({ ref: req.params.ref }));
      if (!found) return notYours(res);

      const { rows: quality } = await req.db.find(
        'quality_results', { case_id: found.case_id }, { limit: 1000 });
      const { rows: photos } = await req.db.find('files', {
        box_id: String(found._id), kind: 'pack_photo', state: { $ne: 'expired' },
      }, { limit: 20 });

      res.json({
        ...req.redact(found),
        next: nextStates('box', found, req.user, {
          quality_results: quality,
          pack_photo_count: photos.length,
        }).map((m) => ({ to: m.to, ok: m.ok, reason: m.ok ? null : m.reason })),
      });
    } catch (e) { next(e); }
  });

  r.post('/', authorize('dispatch', 'create'),
    validate(z.object({
      case_id: z.string().min(1),
      set_from: z.number().int().min(1),
      set_to: z.number().int().min(1),
      packaging_type: z.string().min(1),
    })),
    async (req, res, next) => {
      try {
        const theCase = await req.db.findOne('cases', { _id: req.body.case_id });
        if (!theCase) return res.status(400).json({ error: 'No such case.' });

        // On a white-label account the box carries the partner's brand, so
        // it records which version of their kit it was printed from. The
        // version, not a copy of the artwork: a reprint six months later
        // would otherwise quietly use the current kit, and nobody could say
        // which boxes carry the old logo.
        // Which brand goes on this, and is there one to put on it.
        //
        // Read from the **chair**, not the account: since 06-12-2026 one
        // partner can trade both ways, so "is this white label" has no
        // answer without knowing whose dentist the case came from. A chair
        // that does not say, on an account that trades both ways, is
        // refused rather than guessed — a box printed in the wrong brand is
        // unpacked and done again.
        const owner = await req.db.findOne('partners', { _id: theCase.partner_id });
        let kitVersion = null;
        const chair = await req.db.findOne('dentists', { _id: theCase.dentist_id });
        // Only where the ambiguity is real. An account trading a single way
        // has nothing to decide, and one the portal cannot find at all is a
        // different fault from an undecided chair — refusing there would
        // turn a missing record into a production stoppage.
        if (engagementsOf(owner).length > 1 && !engagementOfDentist(owner, chair)) {
          return res.status(409).json({
            error: 'This account trades both as a distributor and as an OEM, and this '
              + 'chair does not say which way it is supplied. Set that on the dentist '
              + 'before anything is made for them.',
            code: 'GUARD',
          });
        }
        if (needsBrandKit(owner, chair)) {
          const kit = await req.db.findOne('brand_kits', {
            partner_id: String(owner._id), state: 'approved',
          });
          if (!kit) {
            return res.status(409).json({
              error: 'This is a white-label account with no approved brand kit. A box is not packed in a brand nobody has signed off.',
              code: 'GUARD',
            });
          }
          kitVersion = kit.version;
        }

        const seq = await req.db.nextSeq(seqKey('box'));
        const now = new Date();

        const created = await req.db.insert('boxes', {
          ref: makeRef('box', seq),
          partner_id: theCase.partner_id,
          case_id: String(theCase._id),
          brand_kit_version: kitVersion,
          set_from: req.body.set_from,
          set_to: req.body.set_to,
          packaging_type: req.body.packaging_type,
          pack_photo: null,
          weight_grams: null,
          waybill: null,
          state: 'building',
          state_changed_at: now,
          state_changed_by: req.user.id,
          created_at: now,
          created_by: req.user.id,
          updated_at: now,
          updated_by: req.user.id,
        });

        await req.audit('box.create', 'box', created.ref, { after: created.ref });
        res.status(201).json(req.redact(created));
      } catch (e) { next(e); }
    });

  /** The pack photograph and the weight. A box is not closed without the
   *  photograph: it is the only evidence of what was actually in it when a
   *  partner says a tray is missing. */
  r.post('/:ref/pack', authorize('dispatch', 'update'),
    validate(z.object({
      // The id of a photograph already uploaded against this box. It used
      // to be any string at all, so "yes" was a valid pack photograph.
      pack_photo: z.string().min(1),
      weight_grams: z.number().int().positive().nullish(),
    })),
    async (req, res, next) => {
      try {
        const found = await req.db.findOne('boxes', req.scoped({ ref: req.params.ref }));
        if (!found) return notYours(res);
        if (found.state !== 'building') {
          return res.status(409).json({ error: 'This box is already closed.', code: 'WRONG_STATE' });
        }

        // It has to be a photograph that exists, of this box. Before files
        // this field took any string, so "yes" was a valid pack photograph
        // and the one piece of evidence of what was in a box was a word.
        const photo = await req.db.findOne('files', req.scoped({
          _id: req.body.pack_photo, kind: 'pack_photo', box_id: String(found._id),
        }));
        if (!photo) {
          return res.status(400).json({
            error: 'Upload the pack photograph against this box first; then it can be packed.',
          });
        }

        const updated = await req.db.update('boxes', { _id: found._id }, {
          pack_photo: req.body.pack_photo,
          weight_grams: req.body.weight_grams ?? found.weight_grams,
          updated_at: new Date(),
          updated_by: req.user.id,
        });
        await req.audit('box.pack', 'box', found.ref, {});
        res.json(req.redact(updated));
      } catch (e) { next(e); }
    });

  r.post('/:ref/state', authorizeMove('dispatch'),
    validate(z.object({ to: z.string().min(1), reason: z.string().optional() })),
    async (req, res, next) => {
      try {
        const found = await req.db.findOne('boxes', req.scoped({ ref: req.params.ref }));
        if (!found) return notYours(res);

        // Quality has to have passed every set in the box, which is read from
        // R04 rather than from a flag somebody could have set.
        const { rows: quality } = await req.db.find(
          'quality_results', { case_id: found.case_id }, { limit: 1000 });

        // The photograph itself, counted, not a note saying one was taken.
        const { rows: photos } = await req.db.find('files', {
          box_id: String(found._id), kind: 'pack_photo', state: { $ne: 'expired' },
        }, { limit: 20 });

        const out = move('box', found, req.body.to, req.user, {
          reason: req.body.reason,
          quality_results: quality,
          pack_photo_count: photos.length,
        });
        if (!out.ok) {
          const status = out.code === 'NOT_YOURS_TO_MOVE' ? 403 : 409;
          return res.status(status).json({ error: out.reason, code: out.code });
        }

        const updated = await req.db.update('boxes', { _id: found._id }, {
          ...out.patch, updated_at: new Date(), updated_by: req.user.id,
        });
        await req.audit(out.audit.action, 'box', found.ref, {
          before: out.audit.before, after: out.audit.after, reason: req.body.reason,
        });
        res.json(req.redact(updated));
      } catch (e) { next(e); }
    });

  return r;
}

// ---------------------------------------------------------------------------
// M21 · Consignments
// ---------------------------------------------------------------------------

export function consignmentRoutes() {
  const r = Router();
  r.use(needsModule('M21'), withScope('consignments'));

  r.get('/', authorize('dispatch', 'read'),
    list({ filterable: ['courier', 'partner_id'], sort: { created_at: -1 } }));

  r.get('/:ref', authorize('dispatch', 'read'), async (req, res, next) => {
    try {
      const found = await req.db.findOne('consignments', req.scoped({ ref: req.params.ref }));
      if (!found) return notYours(res);

      // The history comes from R08, oldest first, because that is the story
      // of where the box went and it is not ours to edit.
      const { rows: events } = await req.db.find(
        'tracking_events', { waybill: found.waybill }, { limit: 500, sort: { courier_at: 1 } });

      res.json({ ...req.redact(found), events: events.map((e) => req.redact(e)) });
    } catch (e) { next(e); }
  });

  /**
   * The hand-over. Writes R07, which is the moment our custody ends.
   *
   * The courier is named from a list we have an account with. That list is
   * decision D03 — aggregator or direct accounts — and until it is taken the
   * route accepts any name and says so, rather than inventing a shortlist
   * that would have to be unpicked later.
   */
  r.post('/', authorize('dispatch', 'approve'),
    validate(z.object({
      box_ref: z.string().min(1),
      courier: z.string().min(2),
      waybill: z.string().min(3),
      manifest_ref: z.string().nullish(),
      received_by: z.string().nullish(),
    })),
    async (req, res, next) => {
      try {
        const box = await req.db.findOne('boxes', req.scoped({ ref: req.body.box_ref }));
        if (!box) return res.status(400).json({ error: 'No such box.' });
        if (box.state !== 'closed') {
          return res.status(409).json({
            error: 'Only a closed box is handed over.', code: 'WRONG_STATE',
          });
        }

        const clash = await req.db.findOne('consignments', { waybill: req.body.waybill });
        if (clash) {
          return res.status(409).json({ error: 'That waybill is already on another consignment.' });
        }

        const now = new Date();
        const seq = await req.db.nextSeq(seqKey('consignment'));

        // The freight, decided here and written down, not re-decided later.
        // A rule re-run in March against a threshold that has since moved
        // would give a different answer about a parcel that has already
        // gone, and the waybill in the courier's hand would disagree with
        // the portal.
        const valuePaise = await goodsValueOf(req, box);
        const freight = freightFor(valuePaise);

        // Who it is going to, copied now rather than read later.
        //
        // 21 CFR 820.160(b) wants the name and address of the initial
        // consignee in the distribution record, and the treating dentist is
        // who receives the aligners — Gaurav's decision of 06-12-2026, which
        // is also why the clinic carries a state a courier will match on.
        //
        // A point-in-time copy, like the freight above it: a clinic that
        // moves in March must not rewrite where a parcel went in December.
        // Null where the case or the dentist cannot be found, because a gap
        // that is visible is better than an address invented to fill it.
        const theCase = box.case_id
          ? await req.db.findOne('cases', { _id: String(box.case_id) })
          : null;
        const toWhom = theCase?.dentist_id
          ? await req.db.findOne('dentists', { _id: String(theCase.dentist_id) })
          : null;

        const created = await req.db.insert('consignments', {
          ref: makeRef('consignment', seq),
          partner_id: box.partner_id,
          case_id: box.case_id,
          box_id: String(box._id),
          courier: req.body.courier,
          waybill: req.body.waybill,
          consignee_name: toWhom?.name ?? null,
          consignee_address: toWhom?.clinic_address ?? null,
          consignee_city: toWhom?.city ?? null,
          consignee_state: toWhom?.clinic_state ?? null,
          consignee_pin: toWhom?.pin_code ?? null,
          picked_up_at: now,
          delivered_at: null,
          proof_of_delivery: null,
          claim_ref: null,
          goods_value_paise: valuePaise ?? 0,
          // Null where the value could not be worked out: the box still
          // ships, and the gap is visible rather than resolved by guessing
          // in the direction that charges somebody.
          freight_borne_by: freight.ok ? freight.borne_by : null,
          courier_charge_paise: 0,
          courier_charge_at: null,
          freight_invoice_ref: null,
          created_at: now,
          created_by: req.user.id,
          updated_at: now,
          updated_by: req.user.id,
        });

        await req.db.insert('hand_overs', {
          at: now,
          box_ref: box.ref,
          courier: req.body.courier,
          waybill: req.body.waybill,
          manifest_ref: req.body.manifest_ref ?? null,
          weight_grams: box.weight_grams ?? null,
          packaging_type: box.packaging_type,
          pack_photo: box.pack_photo,
          received_by: req.body.received_by ?? null,
          box_id: String(box._id),
          case_id: box.case_id,
          consignment_id: String(created._id),
          actor_id: req.user.id,
          actor_role: req.user.role,
          actor_name: req.user.name,
          created_by: req.user.id,
          release: req.release,
        });

        await req.db.update('boxes', { _id: box._id }, {
          state: 'handed_over',
          state_changed_at: now,
          state_changed_by: req.user.id,
          waybill: req.body.waybill,
          consignment_id: String(created._id),
          updated_at: now,
          updated_by: req.user.id,
        });

        await req.audit('box.handed_over', 'box', box.ref, { after: req.body.waybill });

        // And the branding charge on the box, if it carries one. ₹100 on a
        // custom-branded box (Gaurav, 06-12-2026), nothing on anything else.
        //
        // Here rather than when the box is closed, because hand-over is the
        // first moment the box has certainly gone. A box closed and then
        // unpacked has cost us the print run, but billing for a box that
        // never left is the kind of line a partner telephones about, and
        // rightly.
        //
        // The chair decides, not the account: a firm that trades both ways
        // has distributor chairs whose boxes carry our brand and are not
        // charged for. `perBoxLine` asks `boxBranding`, which is the same
        // rule production printed the box by — so the charge and the
        // printing cannot disagree.
        await chargeForBranding(req, box);

        res.status(201).json(req.redact(created));
      } catch (e) { next(e); }
    });

  /**
   * Putting right a mistyped waybill or courier.
   *
   * Gaurav, 07-12-2026, walking every role for mistakes that ought to be
   * fixable: "if that mistake is not causing any harm then you should give
   * edit access to rectify that mistake."
   *
   * Dispatch could correct nothing at all, and this is the one that bites.
   * A waybill is typed off a courier's label, one digit wrong, and there was
   * no way back: the dentist is handed a tracking number that follows
   * somebody else's parcel or nothing at all, and the portal goes on
   * insisting it is right. That is worse than a blank, because a wrong
   * number is believed.
   *
   * It is also the one correction with a privacy edge, which is why the
   * clash check from the handover is applied again here: a waybill that
   * belongs to another consignment would show one partner the movements of
   * another's parcel.
   *
   * The handover register row is **not** touched. It is the evidence of what
   * was declared to the courier at that moment, and 21 CFR 11.10(e) is the
   * rule the whole portal follows here — a correction must not obscure what
   * was recorded before it. So the register keeps the original, the
   * consignment carries the corrected number, and the audit event holds both.
   *
   * Only before delivery. Once a parcel has arrived against a waybill, that
   * waybill is part of how it was proved to have arrived.
   */
  r.post('/:ref/waybill', authorize('dispatch', 'update'),
    validate(z.object({
      waybill: z.string().min(3),
      courier: z.string().min(2).optional(),
      reason: z.string().min(5),
    })),
    async (req, res, next) => {
      try {
        const found = await req.db.findOne('consignments', req.scoped({ ref: req.params.ref }));
        if (!found) return notYours(res);

        if (found.delivered_at) {
          return res.status(409).json({
            code: 'WRONG_STATE',
            error: 'This parcel has been delivered against that waybill, so the waybill '
              + 'is part of the proof it arrived. Raise what went wrong on the case instead.',
          });
        }

        const clash = await req.db.findOne('consignments', { waybill: req.body.waybill });
        if (clash && String(clash._id) !== String(found._id)) {
          return res.status(409).json({
            error: 'That waybill is already on another consignment.',
            code: 'GUARD',
          });
        }

        const updated = await req.db.update('consignments', { _id: found._id }, {
          waybill: req.body.waybill,
          ...(req.body.courier ? { courier: req.body.courier } : {}),
          updated_at: new Date(),
          updated_by: req.user.id,
        });

        await req.audit('consignment.waybill', 'consignment', found.ref, {
          before: { waybill: found.waybill, courier: found.courier },
          after: { waybill: updated.waybill, courier: updated.courier },
          reason: req.body.reason,
        });
        res.json(req.redact(updated));
      } catch (e) { next(e); }
    });

  /** A courier scan. Appended to R08 and never replaced, because the next
   *  scan does not make the last one untrue. */
  r.post('/:ref/event', authorize('dispatch', 'update'),
    validate(z.object({
      status: z.string().min(2),
      location: z.string().nullish(),
      courier_at: z.coerce.date(),
      proof_of_delivery: z.string().nullish(),
    })),
    async (req, res, next) => {
      try {
        const found = await req.db.findOne('consignments', req.scoped({ ref: req.params.ref }));
        if (!found) return notYours(res);

        const event = await req.db.insert('tracking_events', {
          at: new Date(),
          waybill: found.waybill,
          courier: found.courier,
          status: req.body.status,
          location: req.body.location ?? null,
          courier_at: req.body.courier_at,
          proof_of_delivery: req.body.proof_of_delivery ?? null,
          consignment_id: String(found._id),
          box_id: found.box_id,
          case_id: found.case_id,
          actor_id: req.user.id,
          actor_role: req.user.role,
          actor_name: req.user.name,
          created_by: req.user.id,
          release: req.release,
        });

        // Proof of delivery is what marks it delivered. A status word from a
        // courier API is not proof; the signature or photograph is.
        if (req.body.proof_of_delivery) {
          await req.db.update('consignments', { _id: found._id }, {
            delivered_at: req.body.courier_at,
            proof_of_delivery: req.body.proof_of_delivery,
            updated_at: new Date(),
            updated_by: req.user.id,
          });
          const box = await req.db.findOne('boxes', { _id: found.box_id });
          if (box && box.state === 'in_transit') {
            await req.db.update('boxes', { _id: box._id }, {
              state: 'delivered',
              state_changed_at: req.body.courier_at,
              state_changed_by: req.user.id,
              updated_at: new Date(),
              updated_by: req.user.id,
            });
          }
        }

        await req.audit('tracking.event', 'consignment', found.ref, { after: req.body.status });
        res.status(201).json(req.redact(event));
      } catch (e) { next(e); }
    });

  /**
   * What the courier actually billed for this consignment.
   *
   * Gaurav, 06-12-2026: below ₹5,000 the partner pays "actual courier cost".
   * The actual cost is not known at hand-over — it arrives on the courier's
   * own bill days later — so it is recorded here, and only then can it be
   * charged on. Nothing is estimated: a freight figure a partner cannot
   * check is one we cannot defend either.
   *
   * Recorded whoever bears it, because the cost of carrying our own parcels
   * is worth knowing even when nobody is billed for it.
   */
  r.post('/:ref/courier-charge', authorize('dispatch', 'update'),
    validate(z.object({
      rupees: z.number().positive(),
      reference: z.string().nullish(),
    })),
    async (req, res, next) => {
      try {
        const found = await req.db.findOne('consignments', req.scoped({ ref: req.params.ref }));
        if (!found) return notYours(res);

        const charge = Math.round(req.body.rupees * 100);
        const updated = await req.db.update('consignments', { _id: found._id }, {
          courier_charge_paise: charge,
          courier_charge_at: new Date(),
          updated_at: new Date(),
          updated_by: req.user.id,
        });
        await req.audit('consignment.courier_charge', 'consignment', found.ref, {
          after: { charge_paise: charge, reference: req.body.reference ?? null },
        });

        // And on to the partner, where they bear it. The rule decides; this
        // route does not know the threshold and should not.
        const out = freightLine({
          valuePaise: found.goods_value_paise ?? null,
          charge_paise: charge,
          consignmentRef: found.ref,
        });

        if (found.freight_borne_by !== 'partner') {
          return res.json({
            ...req.redact(updated),
            note: 'Recorded. We bear the freight on this consignment, so nothing is charged on.',
          });
        }
        if (!out.ok) {
          return res.json({ ...req.redact(updated), note: out.reason });
        }

        const partner = await req.db.findOne('partners', { _id: String(found.partner_id) });
        if (!partner) {
          // The charge is recorded either way. A bill we cannot pass on is a
          // gap to go and look at, not a reason to lose the courier's figure
          // — and a 500 here would lose it.
          await req.audit('invoice.failed', 'consignment', found.ref, {
            after: { for: 'freight', why: 'the partner on this consignment could not be read' },
          });
          return res.json({
            ...req.redact(updated),
            note: 'Recorded. The partner on this consignment could not be read, so the '
              + 'freight has not been charged on; the trail says so.',
          });
        }

        const kase = found.case_id
          ? await req.db.findOne('cases', { _id: String(found.case_id) })
          : null;
        const invoice = await invoiceForCharges(req, {
          partner,
          lines: [out.line],
          caseRef: kase?.ref ?? null,
        });
        await req.db.update('consignments', { _id: found._id }, {
          freight_invoice_ref: invoice?.ref ?? null,
          updated_at: new Date(),
          updated_by: req.user.id,
        });

        return res.json({
          ...req.redact(updated),
          freight_invoice_ref: invoice?.ref ?? null,
          note: invoice?.ref
            ? `Charged on to the partner on ${invoice.ref}.`
            : 'Recorded. The freight could not be invoiced; the trail says why.',
        });
      } catch (e) { next(e); }
    });

  /** A claim against the courier for a box lost or damaged in transit. */
  r.post('/:ref/claim', authorize('dispatch', 'update'),
    validate(z.object({ claim_ref: z.string().min(1), reason: z.string().min(5) })),
    async (req, res, next) => {
      try {
        const found = await req.db.findOne('consignments', req.scoped({ ref: req.params.ref }));
        if (!found) return notYours(res);

        const days = SETTINGS.courier_claim_window_days;
        if (days === null) {
          // The number has not been decided, so the portal does not pretend
          // to know whether this claim is in time. It records it and says so.
          await req.audit('consignment.claim', 'consignment', found.ref, {
            after: req.body.claim_ref, reason: req.body.reason,
          });
          const updated = await req.db.update('consignments', { _id: found._id }, {
            claim_ref: req.body.claim_ref, updated_at: new Date(), updated_by: req.user.id,
          });
          return res.json({
            ...req.redact(updated),
            note: 'Recorded. The claim window (courier_claim_window_days) has not been decided, so the portal cannot say whether this is in time.',
          });
        }

        const span = (Date.now() - new Date(found.picked_up_at).getTime()) / 86400000;
        if (span > days) {
          return res.status(409).json({
            error: `A claim is made within ${days} days of hand-over. This one was handed over ${Math.floor(span)} days ago.`,
            code: 'GUARD',
          });
        }

        const updated = await req.db.update('consignments', { _id: found._id }, {
          claim_ref: req.body.claim_ref, updated_at: new Date(), updated_by: req.user.id,
        });
        await req.audit('consignment.claim', 'consignment', found.ref, {
          after: req.body.claim_ref, reason: req.body.reason,
        });
        res.json(req.redact(updated));
      } catch (e) { next(e); }
    });

  return r;
}
