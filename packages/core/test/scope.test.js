import { test } from 'node:test';
import assert from 'node:assert/strict';

import { scopeFor, scopedQuery, isDenied, LOGIN_KEYS,
  MODULES, MODULE_COLLECTION, AREAS, ACCESS, ACCESS_GRID, LIFECYCLES, can,
} from '../src/index.js';
import { USERS } from './fixtures.js';

// The check CLAUDE.md asks for on every record type: another user cannot see
// this. Here it is at the level the rest of the system inherits it from.

test('a partner sees only its own records', () => {
  const q = scopeFor(USERS.partnerA, 'cases');
  assert.deepEqual(q, { partner_id: 'p-coastal' });
});

test('one partner cannot reach another partner records', () => {
  const a = scopedQuery(USERS.partnerA, 'cases', { _id: 'c-877' });  // Northline case
  // The id is in the query, but so is the partner, so it cannot match.
  assert.equal(a.partner_id, 'p-coastal');
  assert.equal(a._id, 'c-877');

  const b = scopedQuery(USERS.partnerB, 'cases', { _id: 'c-884' });  // Coastal case
  assert.equal(b.partner_id, 'p-northline');
});

test('a filter cannot widen scope', () => {
  // Somebody passes partner_id in the filter, hoping to look elsewhere.
  const q = scopedQuery(USERS.partnerA, 'cases', { partner_id: 'p-northline' });
  assert.equal(q.partner_id, 'p-coastal', 'scope must win');
});

test('a partner cannot reach the factory collections at all', () => {
  for (const c of ['batches', 'machines', 'material_lots', 'purchase_orders']) {
    assert.ok(isDenied(scopeFor(USERS.partnerA, c)), `${c} was reachable`);
  }
});

test('scope fails closed when the user is missing what it needs', () => {
  assert.ok(isDenied(scopeFor(USERS.partnerNoAccount, 'cases')));
  assert.ok(isDenied(scopeFor(USERS.salesHeadNoTerritory, 'partners')));
  assert.ok(isDenied(scopeFor(null, 'cases')));
  assert.ok(isDenied(scopeFor({ role: 'marketing' }, 'cases')));
});

test('no role falls back to everything by accident', () => {
  // Only the three 'all' roles may ever produce an empty fragment on a
  // partner-owned collection.
  const open = LOGIN_KEYS.filter((role) => {
    const q = scopeFor({ role, id: 'x', partner_id: 'p', territories: ['t'], stations: ['s'] }, 'partners');
    return !isDenied(q) && Object.keys(q).length === 0;
  });
  assert.deepEqual(open.sort(), [
    'accounts', 'admin', 'management', 'sales_program_head', 'super_admin', 'support',
  ]);
});

test('a sales head sees their territories, a member sees only their own', () => {
  assert.deepEqual(scopeFor(USERS.salesHead, 'partners'), {
    territory: { $in: ['west', 'south'] },
  });
  assert.deepEqual(scopeFor(USERS.salesMember, 'partners'), { owner_id: 'u-06' });
});

test('a caller keeps sight of what they brought in, wherever it goes', () => {
  // Decided by Gaurav on 07-12-2026, after walking the desks found the two
  // halves of the repo disagreeing: CLAUDE.md said whoever sourced a lead
  // keeps seeing it wherever it goes, and this test said the opposite — that
  // a lead crossing to sales leaves the caller's board. His answer: the
  // caller keeps seeing it.
  const q = scopeFor(USERS.bizdev, 'leads');

  // The desk still pins the open board, so the call centre's screen is not
  // filled with the field's outbound list.
  const board = q.$or.find((c) => c.desk === 'bizdev');
  assert.deepEqual(board?.state?.$in, ['new', 'contacted', 'qualified']);

  // And two clauses with no desk on them at all: what is mine to work, and
  // what I brought in. Either reaches a lead now sitting with sales.
  assert.ok(q.$or.some((c) => c.owner_id === USERS.bizdev.id && !c.desk),
    'a caller cannot see a lead of their own once it crosses');
  assert.ok(q.$or.some((c) => c.sourced_by === USERS.bizdev.id && !c.desk),
    'a caller cannot see a lead they sourced once it crosses');

  assert.ok(isDenied(scopeFor(USERS.bizdev, 'cases')));
});

/**
 * Added 03-12-2026 with the road that lets Business Development close a lead
 * and raise the account itself. The letter in the grid and the scope have to
 * agree, or the screen says "nothing here" to somebody the matrix says may
 * see it — which is the fault this file exists to stop.
 */
test('Business Development sees the accounts it raised, and no others', () => {
  assert.deepEqual(scopeFor(USERS.bizdev, 'partners'), { owner_id: USERS.bizdev.id });

  // The head sees by credit rather than by name: what the desk sourced or
  // nurtured, which is the book the head answers for.
  const head = scopeFor({ ...USERS.bizdev, role: 'bizdev_head' }, 'partners');
  assert.deepEqual(head.$or, [{ sourced_desk: 'bizdev' }, { credit_desks: 'bizdev' }]);

  // Territories stay the sales desk's own division of the country.
  assert.ok(isDenied(scopeFor(USERS.bizdev, 'territories')));
});

test('the planning lead sees every planner\'s work, and a planner sees their own', () => {
  // The whole difference between the two roles. Their letters are
  // identical — see the access grid — so if scope did not separate them
  // the lead would have no way to answer for a case sitting on somebody
  // else's desk, which is the job.
  assert.deepEqual(scopeFor(USERS.planningLead, 'plans'), {});
  assert.deepEqual(scopeFor(USERS.planningLead, 'cases'), {});

  const mine = scopeFor(USERS.planner, 'cases');
  assert.ok(mine.$or, 'a planner was given the whole queue');
  assert.ok(JSON.stringify(mine).includes(USERS.planner.id));
});

test('the planning lead still cannot reach the factory or anybody\'s money', () => {
  // 'planning_all' returns everything, so the list it is checked against is
  // the only thing standing between the lead and the whole database.
  for (const out of ['invoices', 'partners', 'leads', 'batches', 'material_lots']) {
    assert.ok(isDenied(scopeFor(USERS.planningLead, out)), `the lead reached ${out}`);
  }
});

test('an operator sees only their own station', () => {
  assert.deepEqual(scopeFor(USERS.operator, 'batches'), { station: { $in: ['trim-1'] } });
});

test('Accounts cannot reach the factory, Support cannot reach money records', () => {
  assert.ok(isDenied(scopeFor(USERS.accounts, 'batches')));
  assert.ok(isDenied(scopeFor(USERS.accounts, 'material_lots')));
  assert.ok(isDenied(scopeFor(USERS.support, 'invoices')));
});

test('Super Admin, Admin and Management see everything', () => {
  for (const u of [USERS.super, USERS.admin, USERS.management]) {
    assert.deepEqual(scopeFor(u, 'cases'), {});
    assert.deepEqual(scopeFor(u, 'batches'), {});
  }
});

// --- capability and scope have to agree ------------------------------------

test('no role is promised an area whose records its scope cannot reach', () => {
  // The two halves of access are decided in different files, and for a while
  // they disagreed: the grid gave a sales head View on cases, production,
  // dispatch, money and support, and scope handed back nothing for every
  // collection in them. Five screens that answered "nothing here" to a role
  // the matrix said could see them. Nobody reported it, because an empty
  // screen looks like an empty system.
  const sample = (role) => ({
    role, id: 'u-x', partner_id: 'p-1', dentist_id: 'd-1',
    territories: ['west'], stations: ['print-1'],
  });

  const collectionsByArea = {};
  for (const m of MODULES) {
    const c = MODULE_COLLECTION[m.key];
    if (!c) continue;
    (collectionsByArea[m.area] ??= new Set()).add(c);
  }

  const broken = [];
  for (const role of LOGIN_KEYS) {
    for (const area of AREAS) {
      if (area === 'access') continue; // the audit trail has no scope of its own
      if ((ACCESS_GRID[role][area] ?? 0) < ACCESS.READ) continue;
      const collections = [...(collectionsByArea[area] ?? [])];
      if (collections.length === 0) continue;
      const reachable = collections.some((c) => !isDenied(scopeFor(sample(role), c)));
      if (!reachable) broken.push(`${role} is given ${area} and sees none of it`);
    }
  }

  assert.deepEqual(broken, []);
});

/**
 * The drift this catches: a lifecycle names the roles that may make a move,
 * and the route that serves the move asks for an access level in one area. If
 * the two disagree, a role the lifecycle names can never make its own move —
 * the orthodontist was named as the approver of a case and could not approve
 * one, because a case move was authorised against write in the Cases book,
 * which the orthodontist only reads.
 *
 * A state move asks for read on the record's own book and lets the lifecycle
 * decide the rest, so this is what has to hold: every role a lifecycle names
 * can at least read the records it is being asked to move. The area is taken
 * from the module the collection belongs to, so adding a module or moving one
 * between areas keeps this check honest without anybody editing a list here.
 */
test('every lifecycle move can be made by the roles it names', () => {
  const plural = (entity) => (/(s|x|z|ch|sh)$/.test(entity) ? `${entity}es` : `${entity}s`);
  // Three records are shown by a module whose own collection is something
  // else: a dentist and a scan file sit behind the case books, a payment
  // behind the invoice. They are named here because MODULE_COLLECTION has
  // one collection per module and cannot say so itself.
  // A set has no module of its own: one tray is shown under the print order
  // that covers it, on the production screens, which is where anybody asking
  // about it is already standing.
  // A brand kit hangs off the partner account and is shown with it, on the
  // partner screens — there is no module of its own for a logo.
  // A controlled document's collection is `documents`, not
  // `controlled_documents`, so the plural rule above cannot find it.
  // A record request hangs off the case and is shown on the case, in both
  // directions: the planner raises it from the planning screens and the
  // dentist answers it on their own case panel. It has no module of its own
  // for the same reason a scan file has none — it is part of the case book.
  // A clinical query is the same shape as a record request and for the same
  // reason: the planner asks it from the planning screens, the dentist
  // answers it on their own case panel, and it is part of the case book
  // rather than a module of its own.
  const ALSO = {
    dentist: 'cases', scan_file: 'cases', payment: 'money', record_request: 'cases', set_generation: 'cases',
    clinical_query: 'cases',
    set: 'production', brand_kit: 'partners', controlled_document: 'quality',
  };
  const areaOfCollection = (collection) => {
    const key = Object.keys(MODULE_COLLECTION).find((k) => MODULE_COLLECTION[k] === collection);
    return key ? MODULES.find((m) => m.key === key)?.area : null;
  };

  const broken = [];
  const skipped = [];
  for (const [entity, life] of Object.entries(LIFECYCLES)) {
    const area = ALSO[entity] ?? areaOfCollection(plural(entity));
    if (!area) { skipped.push(entity); continue; }
    for (const m of life.moves ?? []) {
      for (const role of m.by ?? []) {
        // '*' is the lifecycle's own way of saying "whoever the route allows".
        if (role === '*') continue;
        if (!can({ role }, area, 'read').ok) {
          broken.push(`${entity}: ${role} cannot read ${area}, so cannot move it to ${m.to}`);
        }
      }
    }
  }
  assert.deepEqual(broken, []);
  // A lifecycle with no module behind it is a record nothing can show, which
  // is worth knowing about even though it is not what this test is for.
  assert.deepEqual(skipped.filter((e) => !['requisition', 'approval'].includes(e)), []);
});
