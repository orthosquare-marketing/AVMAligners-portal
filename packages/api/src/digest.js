// What one person is sent each morning.
//
// Decided on the call of 03-12-2026 (§13) alongside the three channels, and
// it is the thing that makes the other three reasonable: a `news` notice
// goes to the bell alone, which is only defensible if nothing is lost by
// somebody not looking at the bell that day. The digest is how nothing is
// lost.
//
// The building is here rather than in the script, and deliberately. A script
// that can only run against Atlas is a script nobody tests, and an untested
// digest is a daily email that can start naming the wrong people's records
// with nothing to catch it. This takes a store — the real one or the
// in-memory one — so the suite exercises it in full.
//
// Two rules it inherits and does not get to bend:
//
// **Scope.** A person's digest is read through `scopedQuery` like any other
// read, so it can only name records that person could open. The digest is
// not a report with its own idea of who may see what.
//
// **The notice allowlist.** The words come from the same `vars` the bell
// uses, so no patient's name travels. An email leaves the portal.

import {
  scopedQuery, isDenied, TURNS, waitingFor, turnOf, chaseFor,
} from '@avm/core';

/** The collection behind each lifecycle that carries turns. */
export const TURN_COLLECTION = {
  case: 'cases',
  plan: 'plans',
  dentist: 'dentists',
  partner: 'partners',
  print_order: 'print_orders',
  batch: 'batches',
  box: 'boxes',
  nonconformance: 'nonconformances',
  lead: 'leads',
  invoice: 'invoices',
  payment: 'payments',
  brand_kit: 'brand_kits',
};

/** Phase 1 does not issue these, so nothing should be waiting in them. */
const OFF_IN_PHASE_1 = new Set(['tickets', 'material_lots', 'purchase_orders']);

/**
 * The user shape the scope rule takes.
 *
 * Built from the stored record rather than invented, because a digest
 * deciding for itself what somebody can see would be a second definition of
 * scope — and the second definition is always the one that is wrong.
 */
export const asUser = (person) => ({
  id: person._id,
  role: person.role,
  partner_id: person.partner_id ?? null,
  dentist_id: person.dentist_id ?? null,
  territories: person.territories ?? [],
  stations: person.stations ?? [],
});

/**
 * One person's digest, or null when there is nothing to say to them.
 *
 * Returning null rather than an empty digest matters: a daily email that
 * arrives saying nothing teaches people to filter it, and then the one that
 * matters is filtered too.
 */
export async function digestFor(db, person, { since, now = new Date() } = {}) {
  const me = asUser(person);
  const from = since ?? new Date(now.getTime() - 24 * 60 * 60 * 1000);

  // What is still waiting on them, read under scope one collection at a
  // time, exactly as the dashboard does.
  const turnRows = {};
  for (const entity of Object.keys(TURNS)) {
    const collection = TURN_COLLECTION[entity];
    if (!collection || OFF_IN_PHASE_1.has(collection)) continue;

    const q = scopedQuery(me, collection, { state: { $in: Object.keys(TURNS[entity]) } });
    if (isDenied(q)) continue;

    const { rows } = await db.find(collection, q, { limit: 2000 });
    if (rows?.length) turnRows[entity] = rows;
  }
  const waiting = waitingFor(me, turnRows, { now });

  // And what they were told since the last one. Their own notices and
  // nobody else's: scope answers `notices` by `to_user_id` above the role
  // switch, so this cannot reach into another person's bell even for Admin.
  const noticeQ = scopedQuery(me, 'notices', { at: { $gte: from } });
  const notices = isDenied(noticeQ)
    ? []
    : (await db.find('notices', noticeQ, { sort: { at: -1 }, limit: 50 })).rows ?? [];

  if (!waiting.length && !notices.length) return null;

  return {
    to: person._id,
    email: person.email ?? null,
    role: person.role,
    language: person.language ?? 'en',
    since: from,
    waiting,
    // Only the key and its variables, never a built sentence: the wording is
    // chosen when the digest is written, in this person's language, from the
    // same table the screens read.
    notices: notices.map((n) => ({
      say: n.say, vars: n.vars ?? {}, urgency: n.urgency, ref: n.ref ?? null, at: n.at,
    })),
  };
}

/**
 * Everybody's, for whoever is sending them.
 *
 * `people` is passed in rather than read here so the caller decides whether
 * this is the whole portal or one person being looked at.
 */
export async function digestsFor(db, people, opts = {}) {
  const out = [];
  for (const person of people) {
    const one = await digestFor(db, person, opts);
    if (one) out.push(one);
  }
  return out;
}

/**
 * Turns that have been sat on, and who should now hear about it again.
 *
 * Separate from the digest because they are different acts: a digest is a
 * summary somebody reads over tea, a chase is the portal deciding that a
 * case has stopped moving and saying so where it will be noticed. One runs
 * for everybody; this runs over records.
 *
 * **Once a day at most, per record.** The chase is raised by a scheduled
 * script, and a script that is run twice — or run again after a failure —
 * must not say the same thing twice. So a chase already raised for this
 * record inside `quietFor` hours is skipped. The notices collection is the
 * memory for that; nothing extra is stored.
 */
export async function chasesDue(db, { now = new Date(), quietFor = 20 } = {}) {
  const quietSince = new Date(now.getTime() - quietFor * 60 * 60 * 1000);
  const due = [];

  for (const entity of Object.keys(TURNS)) {
    const collection = TURN_COLLECTION[entity];
    if (!collection || OFF_IN_PHASE_1.has(collection)) continue;

    // Read without scope: a stalled case is the portal's problem, not one
    // person's, and there is no reader here to scope to. Nothing of the row
    // travels except what the notice allowlist permits.
    const { rows } = await db.find(
      collection, { state: { $in: Object.keys(TURNS[entity]) } }, { limit: 4000 },
    );

    for (const row of rows ?? []) {
      const turn = turnOf(entity, row, { now });
      const chase = turn && chaseFor(turn, { now });
      if (!chase) continue;

      // Said already today? Then not again. A chase that repeats every run
      // teaches people to ignore chases, which is the opposite of the point.
      const { rows: already } = await db.find('notices', {
        entity, entity_id: String(row._id), say: SAY[chase.stage], at: { $gte: quietSince },
      }, { limit: 1 });
      if (already?.length) continue;

      due.push({ entity, row, turn, chase, say: SAY[chase.stage] });
    }
  }

  return due;
}

/** What a chase says. Two sentences, because the second is a different act. */
const SAY = { chase: 'notice.stillWaiting', escalate: 'notice.stuck' };
