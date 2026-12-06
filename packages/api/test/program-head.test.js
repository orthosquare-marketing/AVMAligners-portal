// Namrata's login.
//
// She walked her own menu on 04-12-2026 and named what she will never open.
// These tests hold that shape still — and, more importantly, hold the two
// halves of it together: a screen off her menu is also refused by the API,
// because a hidden screen whose routes still answer is the same fault as an
// offered screen that would be refused, wearing the other coat.

import test from 'node:test';
import assert from 'node:assert/strict';

import { MODULES, NOT_IN_MENU, LIFECYCLES } from '@avm/core';
import { portal, call } from './harness.js';

const menuOf = async (app, as) => (await call(app, 'GET', '/api/me', { as })).body.menu;

test('four screens are off her menu, and she can say why for each', async () => {
  const { app } = portal();
  const keys = (await menuOf(app, 'programHead')).map((m) => m.key);

  // Machines and calibration: no calibration on a thermoformer, trimming is
  // by hand. Non-conformance: nobody raises one, there is no internal
  // auditor. Controlled documents: ours until the consultant writes them.
  // Medicolegal approval: the seal is the dentist's and she reads it on the
  // case.
  for (const gone of ['M15', 'M17', 'M25', 'M12']) {
    assert.ok(!keys.includes(gone), `${gone} is still offered to the programme head`);
  }
});

test('and what she does coordinate with is still there', async () => {
  const { app } = portal();
  const keys = (await menuOf(app, 'programHead')).map((m) => m.key);

  // She asked to keep these by name: which batch is on which printer and
  // for which case, what quality found, what is packed and what shipped.
  for (const kept of ['M13', 'M14', 'M16', 'M20', 'M21']) {
    assert.ok(keys.includes(kept), `${kept} was taken off the programme head's menu`);
  }
  // And her own half of the business, untouched.
  for (const kept of ['M05', 'M07', 'M09', 'M10', 'M11']) {
    assert.ok(keys.includes(kept), `${kept} was taken off the programme head's menu`);
  }
});

test('a screen off her menu is refused by its routes too', async () => {
  const { app } = portal();
  // Machines are M15. The grid gives her Read on production, so without the
  // exclusion this would answer 200 while the menu pretended it did not
  // exist — access that is real and unreachable, in reverse.
  const r = await call(app, 'GET', '/api/machines?limit=5', { as: 'programHead' });
  assert.equal(r.status, 404);

  // And the roles it was never taken from still reach it.
  const floor = await call(app, 'GET', '/api/machines?limit=5', { as: 'factoryHead' });
  assert.equal(floor.status, 200);
});

test('the exclusions only ever take away', async () => {
  // The list cannot be a way to grant anything: every key in it names a
  // module the role's own area letter already offered. A key that does not
  // is either a typo or somebody trying to use this as a grid.
  const { app } = portal();
  const everyone = (await call(app, 'GET', '/api/meta')).body.modules.map((m) => m.key);

  for (const [role, keys] of Object.entries(NOT_IN_MENU)) {
    for (const key of keys) {
      assert.ok(everyone.includes(key), `${role} excludes ${key}, which is not a module`);
      assert.ok(MODULES.some((m) => m.key === key));
    }
  }
});

// --- the stages she asked for --------------------------------------------

test('the case board shows the partner\'s go-ahead and the courier\'s delivery', async () => {
  const states = LIFECYCLES.case.states;

  // Her sequence, from the 04-12 walkthrough: approved, then the channel
  // partner's go-ahead, then production, then dispatch, then delivered.
  const order = ['approved', 'released', 'in_production', 'dispatched', 'delivered'];
  const at = order.map((s) => states.indexOf(s));
  assert.ok(at.every((i) => i >= 0), `a stage is missing: ${order.join(', ')}`);
  assert.deepEqual([...at].sort((a, b) => a - b), at, 'the stages are out of order');

  // Delivered and in_treatment are different facts: a box in a clinic's
  // reception is not a patient wearing trays.
  assert.ok(states.indexOf('delivered') < states.indexOf('in_treatment'));
});

test('nobody gives a second review, so there is no queue for one', async () => {
  assert.ok(!LIFECYCLES.plan.states.includes('second_review'));
  for (const move of LIFECYCLES.plan.moves) {
    assert.notEqual(move.to, 'second_review');
    assert.ok(!move.from.includes('second_review'));
  }
  // A plan still cannot go for approval without its setup and its counts.
  const out = LIFECYCLES.plan.moves.find((m) => m.to === 'waiting_approval');
  assert.deepEqual([...out.needs].sort(), ['counts_present', 'setup_present']);
});

test('she reads the factory without being able to press anything in it', async () => {
  const { app } = portal();
  const mine = (await call(app, 'GET', '/api/me', { as: 'programHead' })).body;
  for (const area of ['production', 'quality', 'dispatch', 'stock']) {
    assert.equal(mine.me.access[area], 'read', `the programme head can write in ${area}`);
  }
});

// --- correcting a live account ---------------------------------------------
//
// Found on 06-12-2026 by walking her seat: PROGRAM_HEAD_FIELDS has always
// named engagements, territory, brand_profile and the default supply type as
// hers, and the route has always allowed the change whatever state the
// account is in. No screen offered it. The only form that edits an account
// sat on the onboarding screen, which lists accounts in onboarding states
// only — so the moment an account went live, the person who owns those fields
// had no way to reach them.
//
// That matters most for the engagements model settled the same day: an
// account that trades both ways gets its second way of trading from "the
// program head, on the screen, with a reason". These hold the route's half of
// that, so the screen has something to be right about.

const LIVE = {
  _id: 'p-live', ref: 'CP-0100', name: 'Coastal Dental Supplies',
  engagements: [{ kind: 'distributor', box_level: null, since: new Date('2026-10-01') }],
  supply_type_default: 'full', territory: 'south', city: 'Chennai',
  state: 'live', gstin: '33AAAAA0000A1Z5',
  created_at: new Date('2026-10-02'), created_by: 'u-06', owner_id: 'u-06',
};

const withLive = () => portal({ outOfPhase: [], seed: { partners: [LIVE] } });

test('the program head adds a second way of trading to a live account', async () => {
  const { app } = withLive();
  const r = await call(app, 'POST', '/api/partners/CP-0100', {
    as: 'programHead',
    body: {
      engagements: [
        { kind: 'distributor', box_level: null },
        { kind: 'oem', box_level: 'printed' },
      ],
      reason: 'they are opening three of their own chairs under their own brand',
    },
  });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.engagements.length, 2);
  assert.equal(r.body.engagements[1].kind, 'oem');
  assert.equal(r.body.engagements[1].box_level, 'printed');
});

test('a live account will not be changed without a reason', async () => {
  // Other people are already working from it. "Why is this account in the
  // west now" is a question somebody asks in March.
  const { app } = withLive();
  const r = await call(app, 'POST', '/api/partners/CP-0100', {
    as: 'programHead', body: { territory: 'west' },
  });
  assert.equal(r.status, 400);
  assert.match(r.body.error, /Say why it is changing/);
});

test('and nobody else changes how an account trades', async () => {
  const { app } = withLive();
  for (const who of ['salesHead', 'salesMember', 'bizdevHead', 'accounts']) {
    const r = await call(app, 'POST', '/api/partners/CP-0100', {
      as: who,
      body: {
        engagements: [{ kind: 'oem', box_level: 'custom' }],
        reason: 'trying it on from the wrong seat',
      },
    });
    assert.ok(r.status === 403 || r.status === 404, `${who} got ${r.status}`);
  }
});

test('the money fields stay behind their own door', async () => {
  // A credit limit is the money area's, and no reason makes it hers.
  const { app } = withLive();
  const r = await call(app, 'POST', '/api/partners/CP-0100', {
    as: 'programHead',
    body: { credit_limit_paise: 50000000, reason: 'they asked for more room' },
  });
  assert.equal(r.status, 403);
  assert.match(r.body.error, /change through Accounts/);
});
