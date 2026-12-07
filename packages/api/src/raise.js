// Turning a state move into messages for the people it hands work to.
//
// Hooked onto `req.audit` rather than onto each route. Every state move in
// the portal already writes an audit event — CLAUDE.md requires one for
// every create, update, approval and access change — so hooking the audit
// trail reaches all 209 moves at once, and a route added next month is
// covered without anybody remembering to cover it. Which is the point: the
// alternative was nineteen hand-edited routes and the twentieth forgotten.
//
// A notice is a consequence of something recorded, so raising it from the
// place that records is also the honest ordering: nothing is announced that
// is not in the register.
//
// Three things this does and does not do:
//
// **It never tells the person who made the move.** They pressed the button.
//
// **It reads the row unscoped.** A notice goes to the case's own dentist
// whoever moved it, and that resolution is not a question about the mover's
// permissions. Nothing of the row reaches a recipient except what the notice
// allowlist permits.
//
// **It never fails the request.** A dentist approving a plan has approved the
// plan; if the bell cannot be written, the approval still stands and the
// failure is the portal's to deal with, not theirs to retry.

import {
  LIFECYCLES, TURNS, noticesFor, varsFor, isWhiteLabel, engagementOfDentist,
} from '@avm/core';

/** Which collection holds each lifecycle's records. */
const COLLECTION = {
  case: 'cases',
  plan: 'plans',
  dentist: 'dentists',
  partner: 'partners',
  patient: 'patients',
  print_order: 'print_orders',
  batch: 'batches',
  set: 'sets',
  box: 'boxes',
  consignment: 'consignments',
  nonconformance: 'nonconformances',
  lead: 'leads',
  invoice: 'invoices',
  payment: 'payments',
  ticket: 'tickets',
  brand_kit: 'brand_kits',
  // The planner's file handover to the floor, and the planner's ask to the
  // dentist. Both were added on 07-12-2026 and both were left out of this
  // map at first, which silently cost them their notices: the hook looks the
  // moved record up by entity, found no collection, and told nobody. The
  // move still worked, so nothing anywhere said the message had not gone.
  set_generation: 'set_generations',
  record_request: 'record_requests',
  clinical_query: 'clinical_queries',
};

/**
 * Everyone a `role:` or `rel:` address resolves to, as user records.
 *
 * A role reaches every active holder of it, because a queue belongs to
 * whoever is on shift and not to one person. A relationship reaches exactly
 * one: the user behind that dentist, that partner, that colleague.
 */
async function peopleFor(db, address, row) {
  const [kind, field] = address.split(':');

  if (kind === 'role') {
    const { rows } = await db.find('users', { role: field, state: 'active' }, { limit: 200 });
    return rows ?? [];
  }

  if (kind === 'rel') {
    const id = row?.[field];
    if (!id) return [];

    // `dentist_id` and `partner_id` point at a dentist or partner record,
    // not at a login — an outside organisation may have several people, or
    // none yet. Everything else points at a colleague's user id directly.
    if (field === 'dentist_id') {
      const { rows } = await db.find('users', { dentist_id: String(id), state: 'active' }, { limit: 20 });
      return rows ?? [];
    }
    if (field === 'partner_id') {
      const { rows } = await db.find('users', { partner_id: String(id), state: 'active' }, { limit: 50 });
      return rows ?? [];
    }
    const one = await db.findOne('users', { _id: String(id) });
    return one && one.state === 'active' ? [one] : [];
  }

  if (kind === 'self') {
    // The organisation itself: every login of that partner.
    const id = row?.[field] ?? row?._id;
    if (!id) return [];
    const { rows } = await db.find('users', { partner_id: String(id), state: 'active' }, { limit: 50 });
    return rows ?? [];
  }

  return [];
}

/**
 * Would a message to this person give our name away?
 *
 * Decides whether a message may go out over our own WhatsApp sender. A
 * dentist of a white-label partner who gets a message from "AVMSmiles" has
 * been told exactly what the white label exists to hide, so until Gaurav
 * settles §5 of the scope those people are not messaged from our number.
 * The bell and the email, which carry no sender branding of ours in the
 * white-label case, still reach them.
 *
 * Renamed 06-12-2026, because it was called `isWhiteLabel` and ended in
 * `return isWhiteLabel(partner)` — which called *itself*, with the partner
 * where the database belonged. The spine's `isWhiteLabel` was shadowed and
 * never reached, so this answered `false` for everybody, and every dentist
 * of every white-label partner was being messaged from our own number. The
 * one thing the function existed to prevent.
 *
 * Asks the chair where there is one. An account can trade both ways now, so
 * "is this partner white label" is no longer the question: a distributor
 * chair of such an account may hear from us by name, and an OEM chair of the
 * same firm may not. Where the chair does not say which way it is supplied,
 * this withholds — the expensive mistake is the one that cannot be taken
 * back.
 */
export async function wouldRevealUs(db, person) {
  if (!person?.partner_id && !person?.dentist_id) return false;

  let partnerId = person.partner_id;
  let dentist = null;
  if (person.dentist_id) {
    dentist = await db.findOne('dentists', { _id: String(person.dentist_id) });
    partnerId = partnerId ?? dentist?.partner_id;
  }
  if (!partnerId) return false;

  const partner = await db.findOne('partners', { _id: String(partnerId) });
  if (!isWhiteLabel(partner)) return false;
  // White label somewhere on the account. Our name is safe only on a chair
  // the account itself says is a distributor chair.
  return engagementOfDentist(partner, dentist) !== 'distributor';
}

/**
 * Where a notice to this person actually goes.
 *
 * Gaurav settled §5 of the scope on 06-12-2026: "For branded, you can
 * directly communicate with patient. But for white labeled, you cannot. You
 * can only communicate with reseller... If dentist want, dentist can see on a
 * portal... but no communication with AVM aligners brand."
 *
 * So on a white-label chair the dentist keeps the bell — they are inside the
 * portal, which is where they already are — and loses every channel that
 * leaves it. An email from our mail server gives us away as surely as a
 * WhatsApp does; the previous rule held back only the WhatsApp, on the
 * grounds that the email carried no branding, which was never true of the
 * address it comes from.
 *
 * Nothing is lost by it: the same notice goes to the partner, who is the
 * person we deal with on those accounts. Returns the channels to use and, so
 * the trail is honest about it, why they were narrowed.
 */
async function reachFor(db, person, notice) {
  const hidden = await wouldRevealUs(db, person);
  if (!hidden) return { channels: notice.channels, withheld: null };

  return {
    // The bell only. Keyed off the notice's own channels so a notice that
    // never wanted a bell does not acquire one here.
    channels: { ...notice.channels, whatsapp: false, email: false },
    withheld: 'white_label_chair',
  };
}

/**
 * The partner's logins for a white-label chair, so what the dentist cannot be
 * told reaches the person we are allowed to tell.
 *
 * Read by the dentist record rather than from the row, because the row is a
 * case or a box and the chair is what decides which way it is supplied — an
 * account that trades both ways has some chairs we may name ourselves to and
 * some we may not.
 */
async function partnerBehind(db, person) {
  if (!person?.dentist_id) return [];
  const dentist = await db.findOne('dentists', { _id: String(person.dentist_id) });
  if (!dentist?.partner_id) return [];
  const { rows } = await db.find('users', {
    partner_id: String(dentist.partner_id), state: 'active',
  }, { limit: 50 });
  return rows ?? [];
}

/**
 * Raise every notice one state move earns.
 *
 * `moved` is what `move()` in core already hands the route: entity, before,
 * after and the record's id. Nothing new has to be passed from a route,
 * which is what lets this hook the audit trail instead of each one.
 */
export async function raiseNotices({ db, channels, moved, actor, override = null }) {
  const { entity, before, after, entity_id: id } = moved ?? {};
  if (!entity || !after) return { raised: 0 };

  const collection = COLLECTION[entity];
  if (!collection) return { raised: 0 };

  // Read the row back, because a notice is addressed by relationship and the
  // audit event carries only a name for the record. Which name varies: the
  // audit trail is deliberately keyed on the reference a person can read
  // aloud, so some routes pass `AVM-2026-0884` and some pass the id. Both
  // are tried rather than one being assumed — the alternative is a notice
  // that silently never fires for half the routes.
  const row = id
    ? (await db.findOne(collection, { _id: String(id) })
      ?? await db.findOne(collection, { ref: String(id) }))
    : null;
  if (!row) return { raised: 0 };

  // A chase is not raised by a state move — it is raised by a record *not*
  // moving, which only the scheduled run can notice — so it hands its own
  // recipients and words in rather than being looked up from the handover
  // table. Everything after this point is the same for both, which is the
  // point of taking the override here and not writing a second sender.
  // A case carries no waybill of its own — it lives on the consignment the
  // box went out on — so the dispatch and delivery notices promised a
  // tracking number the row could not supply. Resolved here rather than the
  // promise being withdrawn, because the tracking number is the whole point
  // of telling a dentist the parcel has left: it is what they book a chair
  // around.
  // The state the record came from, so a rule can narrow on the road taken.
  // A plan reaching `waiting_approval` from `with_lead` means the lead
  // passed it on; reaching it from `draft` means the planner sent it
  // themselves — and the planner wants telling about the first and not the
  // second.
  const extra = { from: before };
  if (row.consignment_id) {
    const con = await db.findOne('consignments', { _id: String(row.consignment_id) });
    if (con?.waybill) extra.waybill = con.waybill;
    if (con?.courier) extra.courier = con.courier;
  }

  const notices = override
    ? [{
      ...override,
      entity,
      state: after,
      entity_id: row._id,
      ref: override.vars?.ref ?? row.ref ?? row.case_ref ?? null,
    }]
    : noticesFor(entity, after, row, extra);
  if (!notices.length) return { raised: 0 };


  let raised = 0;
  const sent = [];

  for (const notice of notices) {
    // One address, or several where a chase names the holder and the role
    // it escalates to. Flattened here so there is one loop below.
    const addresses = Array.isArray(notice.to) ? notice.to : [notice.to];
    const people = [];
    const seen = new Set();
    for (const address of addresses) {
      for (const person of await peopleFor(db, address, row)) {
        if (seen.has(String(person._id))) continue;   // the holder may also be the role
        seen.add(String(person._id));
        people.push(person);
      }
    }

    // On a white-label chair the dentist gets the bell and nothing that
    // leaves the portal, and the partner is told instead. Worked out before
    // the loop so the partner's logins are de-duplicated with anybody
    // already being told — otherwise a partner addressed by the notice *and*
    // standing in for a dentist hears about it twice.
    const reach = new Map();
    for (const person of [...people]) {
      const how = await reachFor(db, person, notice);
      reach.set(String(person._id), how);
      if (!how.withheld) continue;
      for (const instead of await partnerBehind(db, person)) {
        if (seen.has(String(instead._id))) continue;
        seen.add(String(instead._id));
        people.push(instead);
        reach.set(String(instead._id), { channels: notice.channels, withheld: null });
      }
    }

    for (const person of people) {
      // The mover knows. Telling them is noise, and noise is what makes a
      // bell worth ignoring.
      if (actor?.id && String(person._id) === String(actor.id)) continue;

      const how = reach.get(String(person._id)) ?? { channels: notice.channels, withheld: null };

      const out = await channels.send({
        to_user_id: String(person._id),
        to_email: how.channels.email ? (person.email ?? null) : null,
        to_whatsapp: how.channels.whatsapp ? (person.whatsapp ?? person.phone ?? null) : null,
        whatsapp_consent: Boolean(person.whatsapp_consent_at),
        // Kept for the sender's own benefit: even with WhatsApp off on this
        // chair, a channel that ever sends must know it may not use our name.
        white_label: Boolean(how.withheld),
        withheld: how.withheld,
        say: notice.say,
        vars: notice.vars ?? varsFor(row, extra),
        urgency: notice.urgency,
        channels: how.channels,
        entity,
        entity_id: row._id,
        ref: notice.ref,
        // The notice names the screen *this* recipient should land on, and
        // falls back to the turn's screen where it does not. A sealed plan
        // sends the partner to their cases to order it and the planner to
        // their own queue, so one module per notice would send one of them
        // to the wrong place.
        module: notice.module ?? TURNS[entity]?.[after]?.module ?? null,
        raised_by: actor?.id ?? 'portal',
      });

      raised += 1;
      sent.push({ to: String(person._id), say: notice.say, out });
    }
  }

  return { raised, sent };
}

/**
 * Did this audit event record a record arriving in a new state?
 *
 * Keyed on the fact rather than on the action's name, and the difference
 * matters. The obvious test is `action.endsWith('.state')`, which is what
 * this was written as first — and it missed the single most important
 * handover in the portal. A dentist sealing a treatment plan does not go
 * through the state route at all: sealing needs the password re-entered, so
 * it has a route of its own, which audits `plan.approved`. The hook saw an
 * action that did not end in `.state` and told nobody, exactly as before.
 *
 * So the question asked is the true one: does `after` name a state this
 * entity's lifecycle actually has, and is it a different state from
 * `before`? A route inventing its own action name is then covered without
 * anybody having to notice it did.
 */
const landedInAState = (entity, details) => {
  const { before, after } = details;
  if (typeof after !== 'string') return false;      // `plan.update` sends whole records
  if (before === after) return false;               // nothing moved
  return Boolean(LIFECYCLES[entity]?.states?.includes(after));
};

/**
 * The hook itself, wrapped around `req.audit`.
 *
 * Nothing here is allowed to break the request it is attached to. A notice
 * that cannot be written is a notice that was not written; the move it
 * followed has already happened and is already in the register.
 */
export function noticesOnAudit({ audit, db, channels, actor, onError } = {}) {
  return async function auditAndTell(action, entity, id, details = {}) {
    await audit(action, entity, id, details);

    if (!channels || !db) return;
    if (!landedInAState(entity, details)) return;

    try {
      await raiseNotices({
        db,
        channels,
        moved: {
          entity,
          before: details.before,
          after: details.after,
          entity_id: details.entity_id ?? id,
        },
        // The person on the request, captured where req.audit is built. A
        // webhook has none, which is why `details.actor` exists at all.
        actor: details.actor ?? actor ?? null,
      });
    } catch (e) {
      // Reported, never thrown. Swallowing it silently would make a portal
      // that quietly stops talking to people, which is the state it was in
      // before any of this was written.
      if (onError) onError(e);
    }
  };
}
