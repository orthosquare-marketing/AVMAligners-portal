// Price lists, enquiries and leads, territories.
//
// Three small route sets that share one idea: the money and the pipeline are
// kept apart from the clinical side, and each is owned by exactly one desk.

import { Router } from 'express';
import { z } from 'zod';

import {
  move, can, deskOf, mayWork, mayTransfer, mayAssign, onDesk, withNurturer, DESK_NAMES,
  LEAD_SOURCES, BUSINESS_TYPES, CONSENT_METHODS, ENGAGEMENT_KINDS,
  BOX_LEVELS, listIsSound, priceListKeyFor,
  OFFER_KINDS, offerIsSound, makeRef, seqKey, ALIGNER, LIFECYCLES,
} from '@avm/core';
import { authorize, authorizeMove, withScope, needsModule, notYours } from '../middleware.js';
import { list, get, create } from '../handlers.js';

const validate = (schema) => (req, res, next) => {
  const r = schema.safeParse(req.body);
  if (!r.success) return next(r.error);
  req.body = r.data;
  next();
};

// Money arrives as whole rupees from a person and is held as paise. The
// conversion happens once, here, at the edge — never in a calculation
// further in, where two different conversions would eventually disagree.
const rupeesToPaise = (rupees) => Math.round(Number(rupees) * 100);

// ---------------------------------------------------------------------------
// M06 · Price lists
// ---------------------------------------------------------------------------
// A price list is drafted by Accounts and made live by Admin. Once live it is
// never edited: a new price takes a new list with its own in-force date, and
// the old one is superseded. That is what lets an invoice from October still
// be explainable in March.

const newPriceList = z.object({
  name: z.string().min(2),
  // The same two kinds as the partner they are priced for: a price list
  // for a customer type no account can be is a list nothing ever matches.
  customer_type: z.enum(ENGAGEMENT_KINDS),
  supply_type: z.enum(['full', 'phased']),
  // Which box way an OEM list prices. Required on an OEM list and refused on
  // a distributor one — listIsSound says so, and says it in a sentence,
  // because a list the till will never find is worse than no list: the sale
  // is refused with "there is no live price list" and somebody goes hunting
  // through the wrong half of the system.
  box_level: z.enum(BOX_LEVELS).nullish(),
  in_force_from: z.coerce.date(),
  rates: z.array(z.object({
    product: z.string().min(1),
    rupees: z.number().nonnegative(),
  })).min(1),
});

// ---------------------------------------------------------------------------
// Offers. Drafted in the sales area, published by the Sales Program Head
// alone, and applied by the till without anybody asking.
//
// Gaurav, 06-12-2026: "running offers can be configured by marketing team."
// This portal has no marketing login; rather than invent an organisation
// role, drafting is open to the sales area and the lifecycle makes
// publishing hers — which matches the other half of the same conversation,
// where bulk discounts are "negotiated directly by program manager". A
// Marketing login is one row in ACCESS_GRID and one line in the lifecycle's
// `by` list the day he wants one.

const newOffer = z.object({
  name: z.string().min(2),
  kind: z.enum(OFFER_KINDS),
  // One of these, by kind. Checked properly by offerIsSound, which is also
  // what the lifecycle asks before it goes live, so the two cannot disagree.
  percent: z.number().positive().nullish(),
  off_rupees: z.number().positive().nullish(),
  runs_from: z.coerce.date(),
  // Nullable here on purpose, so that offerIsSound is the one thing that
  // says what a sound offer is — and says it in a sentence.
  //
  // Two wrong turns before this: `z.coerce.date()` turns a null into 1
  // January 1970, a perfectly valid date, so a missing end date was reported
  // as "it cannot end before it starts" to somebody who had simply left the
  // field empty. A zod `.refine` fixed the wording and then lost it again,
  // because a schema failure comes back as "Some of that is not right" with
  // the real sentence buried in `details`.
  runs_to: z.coerce.date().nullish(),
  min_quantity: z.number().int().positive().nullish(),
  // A bundle: a block at a price, rather than a rate off the list. Rupees at
  // the edge like every other figure a person types here.
  bundle_quantity: z.number().int().positive().nullish(),
  bundle_rupees: z.number().positive().nullish(),
  // What comes free with it, and how many are held. Both or neither —
  // `offerIsSound` says so in a sentence.
  gift_item: z.string().max(80).nullish(),
  gift_held: z.number().int().positive().nullish(),
  partner_ids: z.array(z.string()).optional(),
  customer_types: z.array(z.enum(ENGAGEMENT_KINDS)).optional(),
  box_levels: z.array(z.enum(BOX_LEVELS)).optional(),
  products: z.array(z.string()).optional(),
});

export function offerRoutes() {
  const r = Router();
  r.use(needsModule('M28'), withScope('offers'));

  r.get('/', authorize('sales', 'read'),
    list({ filterable: ['state', 'kind'], sort: { runs_from: -1 } }));

  r.get('/:ref', authorize('sales', 'read'), async (req, res, next) => {
    try {
      const found = await req.db.findOne('offers', req.scoped({ ref: req.params.ref }));
      if (!found) return notYours(res);
      res.json(req.redact(found));
    } catch (e) { next(e); }
  });

  r.post('/', authorize('sales', 'create'), validate(newOffer), async (req, res, next) => {
    try {
      const seq = await req.db.nextSeq(seqKey('offer', new Date()));
      const now = new Date();
      const body = {
        ref: makeRef('offer', seq, { year: now.getFullYear() }),
        name: req.body.name.trim(),
        kind: req.body.kind,
        percent: req.body.kind === 'percent' ? (req.body.percent ?? null) : null,
        // Rupees at the edge, paise inside, like every other figure a person
        // types in this portal.
        off_paise: req.body.kind === 'per_unit'
          ? Math.round((req.body.off_rupees ?? 0) * 100)
          : 0,
        bundle_quantity: req.body.kind === 'bundle' ? (req.body.bundle_quantity ?? null) : null,
        bundle_paise: req.body.kind === 'bundle' && req.body.bundle_rupees
          ? Math.round(req.body.bundle_rupees * 100)
          : 0,
        gift_item: req.body.gift_item?.trim() || null,
        gift_held: req.body.gift_held ?? null,
        runs_from: req.body.runs_from,
        runs_to: req.body.runs_to ?? null,
        min_quantity: req.body.min_quantity ?? null,
        partner_ids: req.body.partner_ids ?? [],
        customer_types: req.body.customer_types ?? [],
        box_levels: req.body.box_levels ?? [],
        products: req.body.products ?? [],
        state: 'draft',
        state_changed_at: now,
        state_changed_by: req.user.id,
        ended_reason: null,
        approved_by: null,
        created_at: now, created_by: req.user.id,
        updated_at: now, updated_by: req.user.id,
      };

      // Said now rather than at publishing time. A draft the portal would
      // refuse to publish is a draft somebody will come back to in a week
      // and have to work out from a refusal; said here, the sentence arrives
      // while they are still looking at the form.
      const sound = offerIsSound(body);
      if (!sound.ok) return res.status(400).json({ error: sound.reason, code: sound.code });

      const created = await req.db.insert('offers', body);
      await req.audit('create', 'offer', created.ref, { after: created });
      res.status(201).json(req.redact(created));
    } catch (e) { next(e); }
  });

  /**
   * Sending up, publishing, ending — the lifecycle decides who. Marketing
   * draft and submit; Management let it out, because an offer is a discount
   * given to everybody at once (Gaurav, 07-12-2026). A sales member may draft
   * one and may not run one.
   *
   * The states come off LIFECYCLES rather than being listed here. They were
   * listed here, and adding `submitted` to the spine left this line refusing
   * the very move the spine had just allowed — with a field error, which
   * reads like a typo rather than a portal disagreeing with itself.
   */
  r.post('/:ref/state', authorizeMove('sales'),
    validate(z.object({
      to: z.enum(LIFECYCLES.offer.states),
      reason: z.string().nullish(),
    })),
    async (req, res, next) => {
      try {
        const found = await req.db.findOne('offers', req.scoped({ ref: req.params.ref }));
        if (!found) return notYours(res);

        const out = move('offer', found, req.body.to, req.user, { reason: req.body.reason });
        if (!out.ok) {
          const status = out.code === 'NOT_YOURS_TO_MOVE' ? 403 : 409;
          return res.status(status).json({ error: out.reason, code: out.code });
        }

        const patch = {
          ...out.patch, updated_at: new Date(), updated_by: req.user.id,
        };
        if (req.body.to === 'live') patch.approved_by = req.user.id;
        if (req.body.to === 'ended') patch.ended_reason = req.body.reason ?? null;

        const updated = await req.db.update('offers', { _id: found._id }, patch);
        await req.audit(`offer.${req.body.to}`, 'offer', found.ref, {
          before: found.state, after: req.body.to, reason: req.body.reason ?? null,
        });
        res.json(req.redact(updated));
      } catch (e) { next(e); }
    });

  return r;
}

export function priceListRoutes() {
  const r = Router();
  r.use(needsModule('M06'), withScope('price_lists'));

  r.get('/', authorize('money', 'read'),
    list({ filterable: ['state', 'customer_type', 'supply_type'], sort: { in_force_from: -1 } }));

  r.get('/:ref', authorize('money', 'read'), async (req, res, next) => {
    try {
      const found = await req.db.findOne('price_lists', req.scoped({ _id: req.params.ref }));
      if (!found) return notYours(res);
      res.json(req.redact(found));
    } catch (e) { next(e); }
  });

  r.post('/', authorize('money', 'create'), validate(newPriceList), async (req, res, next) => {
    const sound = listIsSound(req.body);
    if (!sound.ok) return res.status(400).json({ error: sound.reason, code: sound.code });

    req.body.box_level = req.body.customer_type === 'oem' ? req.body.box_level : null;
    req.body.rates = req.body.rates.map((x) => ({
      product: x.product,
      rate_paise: rupeesToPaise(x.rupees),
    }));
    return create({ entity: null, refKind: null, scopeField: null, initialState: 'draft' })(req, res, next);
  });

  /**
   * Sending a drafted list up for approval.
   *
   * Added 07-12-2026. Gaurav, on price lists needing Management's word as
   * well as discounts: "that has to be there." A price list is every rate
   * every partner is charged, so one person moving it to live on their own
   * was the largest unguarded act in the portal — and that person was Admin,
   * who does not set prices and should not be the one deciding a rate is
   * right.
   *
   * `authorizeMove` rather than `authorize`, so that the lifecycle's own `by`
   * list decides and nothing is said twice in two places.
   */
  r.post('/:ref/submit', authorizeMove('money'),
    validate(z.object({ reason: z.string().nullish() })),
    async (req, res, next) => {
      try {
        const found = await req.db.findOne('price_lists', req.scoped({ _id: req.params.ref }));
        if (!found) return notYours(res);

        const out = move('price_list', found, 'submitted', req.user, {});
        if (!out.ok) {
          const status = out.code === 'NOT_YOURS_TO_MOVE' ? 403 : 409;
          return res.status(status).json({ error: out.reason, code: out.code });
        }
        const updated = await req.db.update('price_lists', { _id: found._id }, {
          ...out.patch,
          submitted_by: req.user.id,
          updated_at: new Date(),
          updated_by: req.user.id,
        });
        await req.audit('price_list.submitted', 'price_list', found._id, { after: 'submitted' });
        res.json(req.redact(updated));
      } catch (e) { next(e); }
    });

  /**
   * Sending it back, with the reason Accounts need in order to fix it.
   */
  r.post('/:ref/send-back', authorizeMove('money'),
    validate(z.object({ reason: z.string().min(5).max(1000) })),
    async (req, res, next) => {
      try {
        const found = await req.db.findOne('price_lists', req.scoped({ _id: req.params.ref }));
        if (!found) return notYours(res);

        const out = move('price_list', found, 'draft', req.user, { reason: req.body.reason });
        if (!out.ok) {
          const status = out.code === 'NOT_YOURS_TO_MOVE' ? 403 : 409;
          return res.status(status).json({ error: out.reason, code: out.code });
        }
        const updated = await req.db.update('price_lists', { _id: found._id }, {
          ...out.patch,
          updated_at: new Date(),
          updated_by: req.user.id,
        });
        await req.audit('price_list.sent_back', 'price_list', found._id, {
          after: { reason: req.body.reason },
        });
        res.json(req.redact(updated));
      } catch (e) { next(e); }
    });

  /**
   * Making a list live — Management's, since 07-12-2026 — and it supersedes
   * whatever it replaces in the same step, otherwise two lists are live at
   * once and which one an invoice used becomes a matter of opinion.
   */
  r.post('/:ref/live', authorizeMove('money'), async (req, res, next) => {
    try {
      const found = await req.db.findOne('price_lists', req.scoped({ _id: req.params.ref }));
      if (!found) return notYours(res);

      // Who may do this is in the spine, not here. Accounts hold Full in
      // money and still cannot make a list live, because the lifecycle says
      // the move is Management's — and they must send it up first, because
      // the move out of `draft` does not reach `live`.
      const out = move('price_list', found, 'live', req.user, {});
      if (!out.ok) {
        const status = out.code === 'NOT_YOURS_TO_MOVE' ? 403 : 409;
        return res.status(status).json({ error: out.reason, code: out.code });
      }

      // The box way is part of what makes a list the same list. Without it,
      // making the OEM printed list live would supersede the plain and the
      // custom ones too, and two thirds of the OEM book would go dark with
      // nothing to say why.
      const { rows } = await req.db.find('price_lists', {
        state: 'live',
        ...priceListKeyFor(found),
      }, { limit: 50 });

      for (const old of rows) {
        await req.db.update('price_lists', { _id: old._id }, {
          state: 'superseded',
          state_changed_at: new Date(),
          state_changed_by: req.user.id,
          state_reason: `superseded by ${found.name}`,
          superseded_by: String(found._id),
        });
        await req.audit('price_list.superseded', 'price_list', old._id, { after: String(found._id) });
      }

      const updated = await req.db.update('price_lists', { _id: found._id }, {
        ...out.patch,
        approved_by: req.user.id,
        updated_at: new Date(),
        updated_by: req.user.id,
      });
      await req.audit('price_list.live', 'price_list', found._id, { after: 'live' });
      res.json({ ...req.redact(updated), superseded: rows.length });
    } catch (e) { next(e); }
  });

  return r;
}

// ---------------------------------------------------------------------------
// M07 · Enquiries and leads
// ---------------------------------------------------------------------------
// Business Development calls every new lead and hands the qualified ones to
// sales. Once a lead is with sales, Business Development stops seeing it —
// that is scope, not a rule written here, and it is why the call centre's
// list stays the length of a day's work rather than a year's.

// A six-digit Indian pin code. Checked here rather than trusted, because a
// pin code with five digits routes a visit to nowhere and nobody notices
// until somebody drives there.
const pinCode = z.string().regex(/^[1-9][0-9]{5}$/, 'A pin code is six digits.');

const newLead = z.object({
  name: z.string().min(2),
  city: z.string().optional(),
  phone: z.string().optional(),
  // Trimmed before it is judged: an address pasted with a space on the end
  // is a real address, and refusing it teaches people to retype it badly.
  // Lowercased here rather than left to the model, because the model's
  // casting only runs against MongoDB — leaving it there means the portal
  // stores "Owner@Example.com" in one store and "owner@example.com" in the
  // other, and a lookup by address then works in one and not the other.
  email: z.string().trim().email().transform((v) => v.toLowerCase()).optional(),
  pin_code: pinCode.optional(),
  source: z.enum(LEAD_SOURCES).optional(),
  source_note: z.string().max(200).optional(),
  campaign_tag: z.string().optional(),
  utm: z.object({
    source: z.string().max(200).optional(),
    medium: z.string().max(200).optional(),
    campaign: z.string().max(200).optional(),
    term: z.string().max(200).optional(),
    content: z.string().max(200).optional(),
  }).optional(),
  gclid: z.string().max(400).optional(),
  fbclid: z.string().max(400).optional(),
  firm_name: z.string().max(200).optional(),
  state_name: z.string().max(100).optional(),
  business_type: z.enum(BUSINESS_TYPES).optional(),
  visit_needed: z.boolean().optional(),
  contact_consent: z.boolean().default(false),
  consent_method: z.enum(CONSENT_METHODS).optional(),
  consent_version: z.string().max(100).optional(),
  territory: z.string().optional(),
});

/**
 * What a desk may change on a lead once it exists.
 *
 * Strict on purpose. Consent and its timestamp are not in here, and an
 * unknown field is refused rather than quietly dropped: a caller who sends
 * `contact_consent: false` and gets a 200 back believes they withdrew it.
 */
const editLead = newLead.partial().omit({ contact_consent: true }).strict();

export function leadRoutes() {
  const r = Router();
  r.use(needsModule('M07'), withScope('leads'));

  /**
   * Who the lead may be handed to.
   *
   * The desk's own roster, names only. The head needs this to assign a lead
   * and has no business in the access area, so it is served here rather than
   * from /users: it answers "who is on my desk", not "who has a login".
   */
  r.get('/desk-members', authorize('leads', 'read'), async (req, res, next) => {
    try {
      const desk = DESK_NAMES.includes(req.query.desk) ? req.query.desk : 'bizdev';
      // Asked against a lead that is not theirs to assign, this would be a
      // staff list handed to somebody with no use for it.
      const allowed = mayAssign(req.user, { desk });
      if (!allowed.ok) return res.status(403).json({ error: allowed.reason, code: allowed.code });

      const { rows } = await req.db.find('users', { state: 'active' }, { limit: 200 });
      res.json({
        desk,
        members: rows
          .filter((u) => onDesk(u.role, desk))
          .map((u) => ({ id: String(u._id), name: u.name, role: u.role })),
      });
    } catch (e) { next(e); }
  });

  r.get('/', authorize('leads', 'read'),
    list({ filterable: ['state', 'source', 'campaign_tag'], sort: { next_follow_up: 1 } }));

  r.get('/:ref', authorize('leads', 'read'), async (req, res, next) => {
    try {
      const found = await req.db.findOne('leads', req.scoped({ _id: req.params.ref }));
      if (!found) return notYours(res);
      res.json(req.redact(found));
    } catch (e) { next(e); }
  });

  /**
   * Filling in what the call turned up — stage two.
   *
   * The firm's real name, the state, what kind of business it is and whether
   * they want a visit. None of it is on the ad form, because a form that asks
   * for it is a form nobody completes; it is heard on the call and written
   * down afterwards.
   *
   * Consent is not editable here. It is recorded once, when the lead is
   * created, with the time the portal took itself — a consent record somebody
   * can go back and adjust is not a consent record.
   */
  r.post('/:ref', authorize('leads', 'update'), validate(editLead),
    async (req, res, next) => {
      try {
        const found = await req.db.findOne('leads', req.scoped({ _id: req.params.ref }));
        if (!found) return notYours(res);

        const mine = mayWork(req.user, found);
        if (!mine.ok) return res.status(409).json({ error: mine.reason, code: mine.code });

        if (['won', 'lost'].includes(found.state)) {
          return res.status(409).json({
            error: 'A lead that is won or lost is not edited.',
            code: 'WRONG_STATE',
          });
        }

        const source = req.body.source ?? found.source;
        if (source === 'other' && !(req.body.source_note ?? found.source_note)?.trim()) {
          return res.status(400).json({
            error: 'Say where this one came from. "Other" with nothing beside it tells nobody anything later.',
          });
        }
        if (source !== 'other') req.body.source_note = null;

        const updated = await req.db.update('leads', { _id: found._id }, {
          ...req.body,
          updated_at: new Date(),
          updated_by: req.user.id,
        });
        await req.audit('lead.update', 'lead', found._id, {});
        res.json(req.redact(updated));
      } catch (e) { next(e); }
    });

  r.post('/', authorize('leads', 'create'), validate(newLead), async (req, res, next) => {
    // Consent to be contacted is recorded on the lead, because a call centre
    // working a list is exactly where the DPDP Act bites and "the marketing
    // file said so" is not a record of consent.
    if (!req.body.contact_consent) {
      return res.status(400).json({
        error: 'A lead needs consent to be contacted recorded before it is created.',
      });
    }

    // When and how it was given. The time is taken here rather than accepted
    // from the caller: a consent timestamp somebody else can set is not a
    // consent timestamp. How it was given has to be said, because "yes" on
    // its own does not tell anybody what they agreed to.
    if (!req.body.consent_method) {
      return res.status(400).json({
        error: 'Say how consent was given — a tick on its own is not a record of consent.',
      });
    }
    req.body.consent_at = new Date();

    // "Other" that does not say what it was turns the whole source list back
    // into a free-text box within a month.
    if (req.body.source === 'other' && !req.body.source_note?.trim()) {
      return res.status(400).json({
        error: 'Say where this one came from. "Other" with nothing beside it tells nobody anything later.',
      });
    }
    if (req.body.source !== 'other') delete req.body.source_note;
    // A territory is named, not tagged, and the sales scope matches that name
    // exactly. So "west" typed here and "West" on the territory record are two
    // different territories, and the lead would be invisible to the person who
    // owns it. Where a territory of that name exists, the lead takes its
    // spelling; where none does, the lead keeps what was typed, because
    // inventing a territory from a lead is not this route's business.
    if (req.body.territory) {
      const { rows: known } = await req.db.find('territories', {}, { limit: 500 });
      const match = known.find(
        (x) => (x.name ?? '').toLowerCase() === req.body.territory.toLowerCase(),
      );
      if (match) req.body.territory = match.name;
    }

    // The desk a lead starts on is the desk of whoever entered it: a lead
    // typed in by a caller is inbound, one typed in by the field is outbound.
    // Nobody picks it from a list, because a desk chosen by hand is a desk
    // that gets chosen wrong on a busy afternoon. The program head, who is on
    // both desks, puts a lead she enters herself on the sales desk.
    req.body.owner_id = req.user.id;
    req.body.desk = deskOf(req.user.role) ?? 'sales';
    req.body.sourced_by = req.user.id;
    req.body.sourced_desk = req.body.desk;
    return create({ entity: 'lead', refKind: null, scopeField: null })(req, res, next);
  });

  /** A call outcome. Appended, never replaced: the history of who said what
   *  is the only thing that makes a qualified lead believable. */
  r.post('/:ref/call', authorize('leads', 'update'),
    validate(z.object({
      outcome: z.enum(['no_answer', 'call_back', 'interested', 'not_interested', 'wrong_number']),
      note: z.string().optional(),
      next_follow_up: z.coerce.date().nullish(),
    })),
    async (req, res, next) => {
      try {
        const found = await req.db.findOne('leads', req.scoped({ _id: req.params.ref }));
        if (!found) return notYours(res);

        // Scope let this record through — the sales person who sourced it can
        // see it on the other desk — but seeing is not working. Two desks
        // calling one lead is how a lead gets rung twice in an afternoon.
        const mine = mayWork(req.user, found);
        if (!mine.ok) return res.status(409).json({ error: mine.reason, code: mine.code });

        const outcomes = [...(found.call_outcomes ?? []), {
          at: new Date(),
          by: req.user.id,
          outcome: req.body.outcome,
          note: req.body.note ?? null,
        }];

        // Working a lead is what earns a share of the credit for it, so the
        // caller is added to its credit here rather than at empanelment,
        // where whoever happens to be holding the lead would take it all.
        const updated = await req.db.update('leads', { _id: found._id }, {
          call_outcomes: outcomes,
          ...withNurturer(found, req.user),
          next_follow_up: req.body.next_follow_up ?? found.next_follow_up ?? null,
          updated_at: new Date(),
          updated_by: req.user.id,
        });
        await req.audit('lead.call', 'lead', found._id, { after: req.body.outcome });
        res.json(req.redact(updated));
      } catch (e) { next(e); }
    });

  /**
   * Handing a lead to a member of the desk it is on.
   *
   * Decided 03-12-2026. A lead marketing sends in used to belong to whoever
   * typed it in, and anybody on the desk could work it — so a lead nobody
   * picked up was nobody's fault. The head now gives it to a caller by name,
   * and that caller nurtures it from there.
   *
   * It is not a lifecycle move and not a desk transfer: the lead stays in
   * its state, on its desk, and only the name on it changes.
   */
  r.post('/:ref/assign', authorize('leads', 'update'),
    validate(z.object({ owner_id: z.string().min(1) })),
    async (req, res, next) => {
      try {
        const found = await req.db.findOne('leads', req.scoped({ _id: req.params.ref }));
        if (!found) return notYours(res);

        const allowed = mayAssign(req.user, found);
        if (!allowed.ok) return res.status(403).json({ error: allowed.reason, code: allowed.code });

        if (['won', 'lost'].includes(found.state)) {
          return res.status(409).json({
            error: 'A lead that is won or lost is not handed to anybody.',
            code: 'WRONG_STATE',
          });
        }

        const to = await req.db.findOne('users', { _id: req.body.owner_id });
        if (!to) return res.status(400).json({ error: 'No such person.' });
        if (to.state !== 'active') {
          return res.status(409).json({
            error: 'That login is not active, so nothing can be given to it.',
            code: 'WRONG_STATE',
          });
        }

        const desk = found.desk ?? 'bizdev';
        if (!onDesk(to.role, desk)) {
          return res.status(409).json({
            error: desk === 'bizdev'
              ? 'That person is not on the Business Development desk, which is the desk this lead is on.'
              : 'That person is not on the sales desk, which is the desk this lead is on.',
            code: 'OTHER_DESK',
          });
        }

        const updated = await req.db.update('leads', { _id: found._id }, {
          owner_id: String(to._id),
          assigned_at: new Date(),
          assigned_by: req.user.id,
          updated_at: new Date(),
          updated_by: req.user.id,
        });
        await req.audit('lead.assign', 'lead', found._id, {
          before: found.owner_id ?? null, after: String(to._id),
        });
        res.json(req.redact(updated));
      } catch (e) { next(e); }
    });

  /** Accepting a lead. The sales owner takes it, by name, before it moves —
   *  which is what stops a qualified lead being thrown over a wall. */
  r.post('/:ref/accept', authorize('sales', 'update'), async (req, res, next) => {
    try {
      const found = await req.db.findOne('leads', req.scoped({ _id: req.params.ref }));
      if (!found) return notYours(res);
      if (found.state !== 'qualified') {
        return res.status(409).json({ error: 'Only a qualified lead is accepted.', code: 'WRONG_STATE' });
      }
      // Accepting used to pull the lead across from Business Development,
      // which made the decision to send a distributor a visit the sales
      // desk's own — anybody there could take an inbound lead by accepting
      // it. On 03-12-2026 that decision became the program head's alone, so
      // accepting now only picks up a lead already standing on this desk.
      if ((found.desk ?? 'bizdev') !== 'sales') {
        return res.status(409).json({
          error: 'This lead is with Business Development. Only the Sales Program Head sends it to sales, when the distributor needs a visit.',
          code: 'OTHER_DESK',
        });
      }
      // Whoever nurtured it keeps their share of the credit.
      const updated = await req.db.update('leads', { _id: found._id }, {
        accepted_by: req.user.id,
        owner_id: req.user.id,
        updated_at: new Date(),
        updated_by: req.user.id,
      });
      await req.audit('lead.accept', 'lead', found._id, { after: req.user.id });
      res.json(req.redact(updated));
    } catch (e) { next(e); }
  });

  /**
   * Moving a lead between the desks.
   *
   * Not a lifecycle move: the lead stays in the state it is in, and what
   * changes is who is working it. A lead the field sourced goes to the call
   * centre for phone nurturing and comes back if it needs a visit, and the
   * credit for it is unaffected by where it happens to sit — sourcing is
   * sourcing whoever finishes the job.
   *
   * One person may make the move, and it is not either desk: see
   * SOLE_AUTHORITY in the spine.
   */
  r.post('/:ref/transfer', authorize('leads', 'update'),
    validate(z.object({
      to_desk: z.enum(['bizdev', 'sales']),
      reason: z.string().min(2),
    })),
    async (req, res, next) => {
      try {
        const allowed = mayTransfer(req.user);
        if (!allowed.ok) return res.status(403).json({ error: allowed.reason, code: allowed.code });

        const found = await req.db.findOne('leads', req.scoped({ _id: req.params.ref }));
        if (!found) return notYours(res);

        if ((found.desk ?? 'bizdev') === req.body.to_desk) {
          return res.status(409).json({
            error: `This lead is already with ${req.body.to_desk === 'bizdev' ? 'Business Development' : 'the sales team'}.`,
            code: 'WRONG_STATE',
          });
        }
        if (['won', 'lost'].includes(found.state)) {
          return res.status(409).json({
            error: 'A lead that is won or lost is not moved between desks.',
            code: 'WRONG_STATE',
          });
        }

        const updated = await req.db.update('leads', { _id: found._id }, {
          desk: req.body.to_desk,
          desk_moved_at: new Date(),
          desk_moved_by: req.user.id,
          desk_move_reason: req.body.reason,
          // The lead needs an owner on the desk it lands on, and nobody on
          // that desk has picked it up yet, so it is hers until somebody
          // does. Leaving the old desk's owner on it would hide it from the
          // board it just arrived on.
          owner_id: req.user.id,
          updated_at: new Date(),
          updated_by: req.user.id,
        });
        await req.audit('lead.transfer', 'lead', found._id, {
          before: found.desk ?? 'bizdev', after: req.body.to_desk, reason: req.body.reason,
        });
        res.json(req.redact(updated));
      } catch (e) { next(e); }
    });

  r.post('/:ref/state', authorizeMove('leads'),
    validate(z.object({ to: z.string().min(1), reason: z.string().optional() })),
    async (req, res, next) => {
      try {
        const found = await req.db.findOne('leads', req.scoped({ _id: req.params.ref }));
        if (!found) return notYours(res);

        const mine = mayWork(req.user, found);
        if (!mine.ok) return res.status(409).json({ error: mine.reason, code: mine.code });

        const out = move('lead', found, req.body.to, req.user, {
          reason: req.body.reason,
        });
        if (!out.ok) {
          const status = out.code === 'NOT_YOURS_TO_MOVE' ? 403 : 409;
          return res.status(status).json({ error: out.reason, code: out.code });
        }

        const patch = { ...out.patch, updated_at: new Date(), updated_by: req.user.id };
        if (req.body.to === 'lost') patch.lost_reason = req.body.reason ?? null;

        const updated = await req.db.update('leads', { _id: found._id }, patch);
        await req.audit(out.audit.action, 'lead', found._id, {
          before: out.audit.before, after: out.audit.after, reason: req.body.reason,
        });
        res.json(req.redact(updated));
      } catch (e) { next(e); }
    });

  return r;
}

// ---------------------------------------------------------------------------
// M09 · Territories and targets
// ---------------------------------------------------------------------------
// Small on purpose. A territory is a label that scope uses, and a target is a
// number against it. Everything else about sales performance is a question
// for a report, not a record.

export function territoryRoutes() {
  const r = Router();
  r.use(needsModule('M09'), withScope('territories'));

  r.get('/', authorize('sales', 'read'), list({ filterable: ['owner_id'], sort: { name: 1 } }));

  /**
   * How each territory is doing against its target, three ways.
   *
   * Gaurav, asked whether a rupee target counts money collected, invoices
   * raised or aligners sold: "all three, I guess." They are three different
   * questions and a sales programme is judged on all of them — what was
   * sold, what was billed, and what actually arrived in the bank — so the
   * screen shows the three side by side rather than picking one and calling
   * it progress.
   *
   * Counted from the rows that exist, like every other figure in this
   * portal: no stored progress to go stale, and the three cannot disagree
   * with the invoices and receipts behind them.
   *
   * A territory is a property of the partner account, not of the invoice, so
   * the accounts are read first and the money is attributed through them.
   * Everything goes through `scopedFor`, so a sales head sees their own
   * territories' money and nobody else's.
   */
  r.get('/progress', authorize('sales', 'read'), async (req, res, next) => {
    try {
      const { rows: territories } = await req.db.find('territories', req.scoped({}), { limit: 200 });

      const partners = (await req.db.find(
        'partners', req.scopedFor('partners', {}), { limit: 4000 })).rows ?? [];
      const territoryOf = new Map(partners.map((p) => [String(p._id), p.territory ?? null]));

      const invoices = (await req.db.find(
        'invoices', req.scopedFor('invoices', {}), { limit: 4000 })).rows ?? [];
      const payments = (await req.db.find(
        'payments', req.scopedFor('payments', {}), { limit: 4000 })).rows ?? [];
      const lines = (await req.db.find(
        'invoice_lines', req.scopedFor('invoice_lines', {}), { limit: 20000 })).rows ?? [];

      const alignersBy = new Map();
      for (const l of lines) {
        if (l.product !== ALIGNER) continue;
        // A register row names its invoice by reference, not by id — which
        // is the register's whole point, and was worth a wrong answer of
        // zero aligners before it was looked up.
        const key = String(l.invoice_ref);
        alignersBy.set(key, (alignersBy.get(key) ?? 0) + (l.quantity ?? 0));
      }

      const blank = () => ({ invoiced_paise: 0, invoices: 0, collected_paise: 0, aligners: 0 });
      const byTerritory = new Map();
      const bucket = (name) => {
        const key = (name ?? '').toLowerCase();
        if (!byTerritory.has(key)) byTerritory.set(key, blank());
        return byTerritory.get(key);
      };

      for (const i of invoices) {
        if (i.state === 'cancelled') continue;
        const b = bucket(territoryOf.get(String(i.partner_id)));
        b.invoiced_paise += i.total_paise ?? 0;
        b.invoices += 1;
        b.aligners += alignersBy.get(String(i.ref)) ?? 0;
      }
      for (const p of payments) {
        if (p.state === 'reversed') continue;
        bucket(territoryOf.get(String(p.partner_id))).collected_paise += p.amount_paise ?? 0;
      }

      res.json({
        rows: territories.map((t) => ({
          name: t.name,
          period: t.period,
          target_paise: t.target_paise ?? 0,
          ...(byTerritory.get((t.name ?? '').toLowerCase()) ?? blank()),
        })),
      });
    } catch (e) { next(e); }
  });

  r.post('/', authorize('sales', 'approve'),
    validate(z.object({
      name: z.string().min(2),
      owner_id: z.string().nullish(),
      target_rupees: z.number().nonnegative().default(0),
      period: z.string().min(4),
    })),
    async (req, res, next) => {
      req.body.target_paise = rupeesToPaise(req.body.target_rupees);
      delete req.body.target_rupees;
      return create({ entity: null, refKind: null, scopeField: null })(req, res, next);
    });

  return r;
}
