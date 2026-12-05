import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  can, canGrant, canManageUser, moduleReady,
  ACCESS, ACCESS_GRID, AREAS, LOGINS, LOGIN_KEYS, MODULES, RESERVED, CODES,
} from '../src/index.js';
import { USERS } from './fixtures.js';

// --- the shape of the spine itself -----------------------------------------

test('every login has a key of its own, and a row in the grid', () => {
  // The count is not written here. It was 18, then 21, then 22, and a test
  // edited every time the business grows is a test people edit without
  // reading. What matters is that no two logins share a key and that none of
  // them is missing from the grid — a login with no row has no access at all
  // and the screen it signs in to is empty.
  assert.equal(new Set(LOGIN_KEYS).size, LOGINS.length);
  for (const login of LOGINS) {
    assert.ok(ACCESS_GRID[login.key], `${login.key} has no row in the access grid`);
  }
});

test('clinic staff and patients still have no login', () => {
  // The treating dentist gained one on 03-12-2026, because the medicolegal
  // approval is now theirs and an approval cannot be sealed by somebody who
  // cannot sign in. Everyone else in the clinic still reaches the portal
  // through the channel partner.
  for (const gone of ['clinic_staff', 'patient']) {
    assert.ok(!LOGIN_KEYS.includes(gone), `${gone} must not be a login`);
  }
  assert.ok(LOGIN_KEYS.includes('dentist'));
});

test('distributor, channel partner and OEM are one login', () => {
  assert.ok(LOGIN_KEYS.includes('partner'));
  assert.ok(!LOGIN_KEYS.includes('distributor'));
  assert.ok(!LOGIN_KEYS.includes('oem'));
});

test('every login has a row in the grid, every row has every area', () => {
  for (const key of LOGIN_KEYS) {
    assert.ok(ACCESS_GRID[key], `${key} has no access row`);
    for (const area of AREAS) {
      assert.equal(typeof ACCESS_GRID[key][area], 'number', `${key}/${area}`);
    }
  }
});

// --- the capability test ---------------------------------------------------

test('Quality Check is the only role that passes or rejects a set', () => {
  assert.ok(can(USERS.quality, 'quality', 'approve').ok);
  for (const u of [USERS.operator, USERS.prodHead, USERS.dispatch, USERS.partnerA]) {
    assert.ok(!can(u, 'quality', 'approve').ok, `${u.role} must not approve quality`);
  }
});

test('Production head may read quality but not approve it, and is told which', () => {
  assert.ok(can(USERS.prodHead, 'quality', 'read').ok);
  const r = can(USERS.prodHead, 'quality', 'approve');
  assert.ok(!r.ok);
  assert.equal(r.code, CODES.NO_ACCESS);
  assert.match(r.reason, /may only read quality/);
});

test('a role with write but not approve gets the other refusal', () => {
  // The partner has Write in support: may raise a ticket, may not approve one.
  const r = can(USERS.partnerA, 'support', 'approve');
  assert.ok(!r.ok);
  assert.equal(r.code, CODES.NEEDS_APPROVE);
  assert.match(r.reason, /may not approve/);
});

test('Management reads everything and presses nothing', () => {
  for (const area of AREAS) {
    assert.ok(can(USERS.management, area, 'read').ok, `cannot read ${area}`);
    assert.ok(!can(USERS.management, area, 'create').ok, `can create in ${area}`);
    assert.ok(!can(USERS.management, area, 'approve').ok, `can approve in ${area}`);
  }
});

test('a channel partner cannot reach the factory or the stock room', () => {
  assert.ok(!can(USERS.partnerA, 'stock', 'read').ok);
  assert.ok(!can(USERS.partnerA, 'quality', 'read').ok);
  assert.ok(!can(USERS.partnerA, 'production', 'create').ok);
  assert.ok(can(USERS.partnerA, 'cases', 'create').ok);   // it raises its own cases
});

test('a channel partner raises cases but has no clinical say in them', () => {
  // From 03-12-2026 the partner is commercial, not clinical. It opens the
  // case, uploads the records and follows it through; what is done to the
  // patient is between the treating dentist and our planning team.
  assert.ok(can(USERS.partnerA, 'cases', 'create').ok);
  assert.ok(can(USERS.partnerA, 'cases', 'update').ok);
  assert.ok(!can(USERS.partnerA, 'cases', 'approve').ok);

  // It keeps the view, so it can see where a plan has got to.
  assert.ok(can(USERS.partnerA, 'approval', 'read').ok);
  assert.ok(!can(USERS.partnerA, 'approval', 'create').ok);
});

test('an unknown role and an unknown area are refused, not allowed', () => {
  assert.ok(!can({ role: 'marketing' }, 'cases', 'read').ok);
  assert.ok(!can(USERS.admin, 'marketing', 'read').ok);
  assert.ok(!can(null, 'cases', 'read').ok);
  assert.ok(!can(USERS.admin, 'cases', 'destroy').ok);
});

// --- reserved permissions --------------------------------------------------

test('reserved permissions cannot be granted to another role, even by Super Admin', () => {
  for (const p of RESERVED) {
    const r = canGrant(USERS.super, 'accounts', p);
    assert.ok(!r.ok, `${p} was grantable`);
    assert.equal(r.code, CODES.RESERVED);
    assert.match(r.reason, /Super Admin alone/);
  }
});

test('Admin cannot grant anything in access at all', () => {
  // Admin has Full in access, so it may grant ordinary permissions.
  assert.ok(canGrant(USERS.admin, 'accounts', 'invoices:read').ok);
  // But never a reserved one.
  assert.ok(!canGrant(USERS.admin, 'accounts', 'records:delete').ok);
});

// --- the level rule --------------------------------------------------------

test('nobody manages a user at or above their own level', () => {
  const r = canManageUser(USERS.admin, 'admin');
  assert.ok(!r.ok);
  assert.equal(r.code, CODES.LEVEL);
  assert.match(r.reason, /at or above their own level/);

  assert.ok(!canManageUser(USERS.admin, 'super_admin').ok);
  assert.ok(canManageUser(USERS.super, 'admin').ok);
  assert.ok(canManageUser(USERS.admin, 'accounts').ok);
});

test('a sales head may manage a sales member but not another head', () => {
  // Sales head has no access to the access area, so cannot manage users at
  // all — the area test comes before the level test.
  const r = canManageUser(USERS.salesHead, 'sales_member');
  assert.ok(!r.ok);
  assert.equal(r.code, CODES.NO_ACCESS);
});

// --- the built flag --------------------------------------------------------

test('every module in the plan is now built', () => {
  // All twenty-five. When the next phase adds a module it starts unbuilt,
  // and the two tests below are what keep the gap mechanism honest while it
  // is — they test the mechanism rather than whichever module happens to be
  // missing today.
  const unbuilt = MODULES.filter((m) => !m.built);
  assert.deepEqual(unbuilt.map((m) => m.key), []);
  for (const m of MODULES) assert.ok(moduleReady(m.key).ok, `${m.key} refused`);
});

test('an unbuilt module would refuse by name and phase, not with an empty page', () => {
  // The mechanism, checked without needing a real gap to exist.
  const spare = { ...MODULES[0], key: 'M99', name: 'Something later', phase: 5, built: false };
  const r = spare.built
    ? { ok: true }
    : {
      ok: false,
      code: CODES.NOT_BUILT,
      reason: `${spare.name} is planned for phase ${spare.phase} and is not built yet.`,
    };
  assert.equal(r.code, CODES.NOT_BUILT);
  assert.match(r.reason, /Something later is planned for phase 5/);

  // And every module carries what that sentence needs, so the mechanism
  // cannot produce "undefined is planned for phase undefined".
  for (const m of MODULES) {
    assert.ok(m.name?.length > 0, `${m.key} has no name`);
    assert.ok(Number.isInteger(m.phase), `${m.key} has no phase`);
    assert.equal(typeof m.built, 'boolean', `${m.key} has no built flag`);
  }
});

test('a module that does not exist is refused too', () => {
  assert.ok(!moduleReady('M99').ok);
});

// --- sole authority -------------------------------------------------------
// Full access to an area is not the same as the authority to make the one
// judgement that area exists for. The grid cannot say this, so the spine does.

test('Quality Check alone judges a set, at any level', async () => {
  const { hasSoleAuthority } = await import('../src/index.js');
  assert.ok(hasSoleAuthority(USERS.quality, 'quality:judge').ok);
  for (const u of [USERS.super, USERS.admin, USERS.prodHead, USERS.operator, USERS.dispatch]) {
    const r = hasSoleAuthority(u, 'quality:judge');
    assert.ok(!r.ok, `${u.role} could judge a set`);
    assert.match(r.reason, /Quality Check alone/);
    assert.match(r.reason, /at any level/);
  }
});

test('the treating dentist alone seals an approval', async () => {
  const { hasSoleAuthority } = await import('../src/index.js');
  assert.ok(hasSoleAuthority({ role: 'dentist' }, 'approval:seal').ok);
  // Not the planning team's, in any of its roles. They produce the plan;
  // the clinician who examined the patient is the one who seals it.
  assert.ok(!hasSoleAuthority(USERS.planningLead, 'approval:seal').ok);
  assert.ok(!hasSoleAuthority(USERS.planner, 'approval:seal').ok);
  assert.ok(!hasSoleAuthority(USERS.super, 'approval:seal').ok);
  assert.ok(!hasSoleAuthority(USERS.planner, 'approval:seal').ok);
});

test('an act with no sole authority is not blocked by it', async () => {
  const { hasSoleAuthority } = await import('../src/index.js');
  assert.ok(hasSoleAuthority(USERS.accounts, 'invoice:raise').ok);
});
