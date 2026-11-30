import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  can, canGrantModule, levelFor, accessOf, matrix, move,
  ACCESS, ACCESS_GRID, MODULES, SOLE_AUTHORITY,
} from '../src/index.js';

const planner = { id: 'u-planner', role: 'planner', name: 'A Planner' };
const admin = { id: 'u-admin', role: 'admin', name: 'An Admin' };
const superAdmin = { id: 'u-super', role: 'super_admin', name: 'Super' };
const accounts = { id: 'u-accounts', role: 'accounts', name: 'Accounts' };

const withGrant = (user, module, level) => ({
  ...user,
  grants: [{ module, level, reason: 'covering a gap', granted_by: 'u-admin', granted_at: new Date() }],
});

// --- what a grant does -----------------------------------------------------

test('a grant raises the one module it names and nothing beside it', () => {
  // M18 is stock; a planner has no stock access at all.
  assert.equal(can(planner, 'stock', 'update', 'M18').ok, false);

  const raised = withGrant(planner, 'M18', 'edit');
  assert.equal(can(raised, 'stock', 'update', 'M18').ok, true);

  // M19 is purchase — the same area, a different module. Untouched.
  assert.equal(can(raised, 'stock', 'update', 'M19').ok, false);
  assert.equal(can(raised, 'stock', 'read', 'M19').ok, false);
});

test('a grant never reaches approve, whatever it says', () => {
  const raised = withGrant(planner, 'M18', 'edit');
  const out = can(raised, 'stock', 'approve', 'M18');
  assert.equal(out.ok, false);
  // And the refusal says which of the two refusals it is.
  assert.equal(out.code, 'NEEDS_APPROVE');
});

test('a grant cannot reach the acts that belong to one role alone', () => {
  // Sealing an approval and judging a set are sole authority. A grant tops
  // out at edit, and both of those need more, so no grant can arrive there.
  const raised = withGrant(accounts, 'M12', 'edit');
  assert.equal(can(raised, 'approval', 'approve', 'M12').ok, false);
  assert.ok(Object.keys(SOLE_AUTHORITY).length > 0);
});

test('view grants reading and not writing', () => {
  const raised = withGrant(planner, 'M18', 'view');
  assert.equal(can(raised, 'stock', 'read', 'M18').ok, true);
  assert.equal(can(raised, 'stock', 'update', 'M18').ok, false);
});

test('a grant on one module is not read as access to its whole area', () => {
  // M06 is price lists, M22 is invoices — both money. A partner manager
  // given price lists must not thereby see what anybody was invoiced.
  const raised = withGrant(planner, 'M06', 'view');
  assert.equal(can(raised, 'money', 'read', 'M06').ok, true);
  assert.equal(can(raised, 'money', 'read', 'M22').ok, false);
});

test('without a module named, only the role answers', () => {
  // A route that does not say which module it is gets the floor, never the
  // grant. Forgetting to name the module can only ever refuse too much.
  const raised = withGrant(planner, 'M18', 'edit');
  assert.equal(can(raised, 'stock', 'update').ok, false);
});

test('levelFor says where the access came from', () => {
  const raised = withGrant(planner, 'M18', 'edit');
  assert.deepEqual(levelFor(raised, 'M18').from, 'grant');
  assert.equal(levelFor(raised, 'M18').level, ACCESS.WRITE);
  assert.equal(levelFor(raised, 'M11').from, 'role');
});

// --- who may grant what ----------------------------------------------------

test('nobody grants themselves access', () => {
  const out = canGrantModule(admin, { id: admin.id, role: admin.role }, 'M18', 'edit');
  assert.equal(out.ok, false);
  assert.equal(out.code, 'SELF_GRANT');
});

test('nobody grants above what they hold themselves', () => {
  // Accounts has read on cases, not write. It cannot hand out edit there.
  const out = canGrantModule(accounts, { id: 'someone', role: 'planner' }, 'M10', 'edit');
  assert.equal(out.ok, false);
  assert.equal(out.code, 'ABOVE_GRANTER');

  // But it can pass on the reading it does have, to somebody who lacks it —
  // provided that person's work reaches those records at all. Logistics has
  // no cases from the role and its scope does reach them.
  const read = canGrantModule(accounts, { id: 'someone', role: 'logistics' }, 'M10', 'view');
  assert.equal(read.ok, true, read.reason);
});

test('a grant whose records the person never sees is refused rather than empty', () => {
  // A planner's work does not touch stock. Raising the capability alone
  // would hand them a screen that answers "not found" to everything.
  const out = canGrantModule(superAdmin, { id: 'x', role: 'planner' }, 'M18', 'view');
  assert.equal(out.ok, false);
  assert.equal(out.code, 'OUT_OF_SCOPE');
});

test('the access area is never granted', () => {
  // Otherwise the first grant is "let me grant myself the rest".
  for (const key of ['M01', 'M02', 'M03']) {
    const out = canGrantModule(superAdmin, { id: 'x', role: 'planner' }, key, 'view');
    assert.equal(out.ok, false, `${key} was grantable`);
    assert.equal(out.code, 'NOT_GRANTABLE');
  }
});

test('a grant that changes nothing is refused rather than silently kept', () => {
  // A planner already has cases from the role. Granting view there would
  // leave somebody believing they had fixed a problem.
  const out = canGrantModule(superAdmin, { id: 'x', role: 'planner' }, 'M10', 'view');
  assert.equal(out.ok, false);
  assert.match(out.reason, /already has/);
});

test('only view and edit exist', () => {
  for (const level of ['approve', 'full', 'delete', '', null]) {
    const out = canGrantModule(superAdmin, { id: 'x', role: 'logistics' }, 'M18', level);
    assert.equal(out.ok, false, `${level} was accepted`);
  }
});

test('a module that does not exist cannot be granted', () => {
  const out = canGrantModule(superAdmin, { id: 'x', role: 'logistics' }, 'M99', 'view');
  assert.equal(out.ok, false);
});

// --- the matrix ------------------------------------------------------------

test('the matrix covers every role and every module', () => {
  const rows = matrix();
  assert.equal(rows.length, Object.keys(ACCESS_GRID).length);
  for (const row of rows) {
    assert.equal(Object.keys(row.modules).length, MODULES.length);
  }
});

test('the matrix is derived from the grid being enforced, not kept beside it', () => {
  // If these two could disagree, the screen would be a decoration.
  const rows = matrix();
  for (const row of rows) {
    for (const m of MODULES) {
      assert.equal(row.modules[m.key], ACCESS_GRID[row.role][m.area]);
    }
  }
});

test('accessOf lists every module once, with where the access came from', () => {
  const raised = withGrant(planner, 'M18', 'edit');
  const rows = accessOf(raised);
  assert.equal(rows.length, MODULES.length);
  const stock = rows.find((r) => r.module === 'M18');
  assert.equal(stock.from, 'grant');
  assert.equal(stock.level, ACCESS.WRITE);
});

// --- withdrawing an invitation ---------------------------------------------

test('an unused invitation can be withdrawn', () => {
  // A login that was never used still carries a live temporary password. If
  // the address was wrong, there has to be a way to turn it off without
  // waiting for the wrong person to sign in first.
  const out = move('user', { state: 'invited' }, 'disabled', admin, { level_ok: true });
  assert.equal(out.ok, true, out.reason);
  assert.equal(out.patch.state, 'disabled');
});

test('withdrawing an invitation is not something anybody can do', () => {
  const rec = { state: 'invited' };
  assert.equal(move('user', rec, 'disabled', planner, { level_ok: true }).ok, false);
  // And not to somebody at or above your own level: the route decides that
  // and says so through level_ok, so without it the move refuses.
  assert.equal(move('user', rec, 'disabled', admin, {}).ok, false);
});
