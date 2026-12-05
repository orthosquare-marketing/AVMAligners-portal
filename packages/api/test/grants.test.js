import { test } from 'node:test';
import assert from 'node:assert/strict';

import { MODULES } from '@avm/core';
import { portal, call, SEED } from './harness.js';

// A portal with somebody to manage. The planner has no stock access from the
// role, which is what makes it the useful subject.
const seed = () => ({
  ...SEED,
  users: [
    {
      // Logistics: its scope reaches stock, its role gives it nothing there.
      // Exactly the case a grant is for.
      _id: 'u-17', name: 'Logistics', email: 'logistics@avmsmiles.com', role: 'logistics',
      level: 45, state: 'active', grants: [],
      created_at: new Date(), created_by: 'u-01',
    },
    {
      // A planner's work never touches stock at all, whatever the grid says.
      _id: 'u-10', name: 'A Planner', email: 'planner@avmsmiles.com', role: 'planner',
      level: 45, state: 'active', grants: [],
      created_at: new Date(), created_by: 'u-01',
    },
    {
      _id: 'u-02', name: 'An Admin', email: 'admin@avmsmiles.com', role: 'admin',
      level: 90, state: 'active', grants: [],
      created_at: new Date(), created_by: 'u-01',
    },
  ],
});

const grant = (app, body, as = 'super') =>
  call(app, 'POST', '/api/users/u-17/grant', { as, body });

// --- giving and taking back ------------------------------------------------

test('a grant is recorded with who gave it and why', async () => {
  const { app, store } = portal({ outOfPhase: [], seed: seed() });
  const r = await call(app, 'POST', '/api/users/u-17/grant', {
    as: 'super',
    body: { module: 'M18', level: 'view', reason: 'Covering stores for a fortnight' },
  });
  assert.equal(r.status, 200);

  const after = await call(app, 'GET', '/api/users/u-17/access', { as: 'super' });
  assert.equal(after.status, 200);
  const [g] = after.body.grants;
  assert.equal(g.module, 'M18');
  assert.equal(g.level, 'view');
  assert.equal(g.reason, 'Covering stores for a fortnight');
  assert.ok(g.granted_by, 'the grant says who gave it');
  assert.ok(g.granted_at, 'and when');
});

test('the grant appears in the audit trail with its reason', async () => {
  const { app, store } = portal({ outOfPhase: [], seed: seed() });
  await grant(app, { module: 'M18', level: 'view', reason: 'Covering stores' });

  const trail = store.events.filter((e) => e.action === 'user.grant');
  assert.equal(trail.length, 1);
  assert.equal(trail[0].entity_ref, 'logistics@avmsmiles.com');
  assert.equal(trail[0].reason, 'Covering stores');
  assert.match(String(trail[0].after), /M18/);
});

test('asking twice for the same module replaces rather than stacks', async () => {
  const { app, store } = portal({ outOfPhase: [], seed: seed() });
  await grant(app, { module: 'M18', level: 'view', reason: 'Covering stores' });
  await grant(app, { module: 'M18', level: 'edit', reason: 'Now doing the receipts too' });

  const after = await call(app, 'GET', '/api/users/u-17/access', { as: 'super' });
  assert.equal(after.body.grants.length, 1, 'one grant per module, not two');
  assert.equal(after.body.grants[0].level, 'edit');
});

test('a grant can be taken back, and that is recorded too', async () => {
  const { app, store } = portal({ outOfPhase: [], seed: seed() });
  await grant(app, { module: 'M18', level: 'view', reason: 'Covering stores' });

  const out = await call(app, 'POST', '/api/users/u-17/revoke', {
    as: 'super', body: { module: 'M18' },
  });
  assert.equal(out.status, 200);

  const after = await call(app, 'GET', '/api/users/u-17/access', { as: 'super' });
  assert.equal(after.body.grants.length, 0);
  assert.equal(store.events.filter((e) => e.action === 'user.revoke').length, 1);
});

test('taking back a grant that was never given is refused, not shrugged off', async () => {
  const { app, store } = portal({ outOfPhase: [], seed: seed() });
  const out = await call(app, 'POST', '/api/users/u-17/revoke', {
    as: 'super', body: { module: 'M18' },
  });
  assert.equal(out.status, 409);
});

// --- what a grant cannot do ------------------------------------------------

test('a reason is required, and a token one will not do', async () => {
  const { app, store } = portal({ outOfPhase: [], seed: seed() });
  for (const reason of ['', 'ok', 'asdf']) {
    const out = await grant(app, { module: 'M18', level: 'view', reason });
    assert.equal(out.status, 400, `"${reason}" was accepted as a reason`);
  }
});

test('the access area cannot be granted, even by Super Admin', async () => {
  const { app, store } = portal({ outOfPhase: [], seed: seed() });
  const out = await grant(app, { module: 'M01', level: 'view', reason: 'Needs to see users' });
  assert.equal(out.status, 403);
  assert.match(out.body.error, /not granted/i);
});

test('nothing above view or edit exists', async () => {
  const { app, store } = portal({ outOfPhase: [], seed: seed() });
  for (const level of ['approve', 'full', 'delete']) {
    const out = await grant(app, { module: 'M18', level, reason: 'Trying it on' });
    assert.equal(out.status, 400, `${level} was accepted`);
  }
});

test('nobody widens their own access', async () => {
  const { app, store } = portal({ outOfPhase: [], seed: seed() });
  // u-02 is the Admin; the harness signs in as that user for `as: 'admin'`.
  const out = await call(app, 'POST', '/api/users/u-02/grant', {
    as: 'admin',
    body: { module: 'M18', level: 'edit', reason: 'Because I would like to' },
  });
  assert.equal(out.status, 403);
});

test('somebody without access rights cannot hand access to anybody', async () => {
  const { app, store } = portal({ outOfPhase: [], seed: seed() });
  const out = await call(app, 'POST', '/api/users/u-02/grant', {
    as: 'logistics',
    body: { module: 'M18', level: 'view', reason: 'Helping a colleague out' },
  });
  assert.ok(out.status === 403 || out.status === 404, `got ${out.status}`);
});

test('a grant that scope would make empty is refused, not quietly given', async () => {
  // A planner's work never touches stock records at all. Granting the
  // capability would leave them with a screen that answers "not found" to
  // everything, which is a worse answer than "no".
  const { app } = portal({ outOfPhase: [], seed: seed() });
  const out = await call(app, 'POST', '/api/users/u-10/grant', {
    as: 'super',
    body: { module: 'M18', level: 'view', reason: 'Covering stores for a fortnight' },
  });
  assert.equal(out.status, 403);
  assert.match(out.body.error, /outside/i);
});

// --- the grant actually works ----------------------------------------------

test('after a grant, the person can reach the module — and only that module', async () => {
  const { app, store } = portal({ outOfPhase: [], seed: seed() });

  // Before: no stock at all.
  const before = await call(app, 'GET', '/api/lots?limit=5', { as: 'logistics' });
  assert.ok(before.status === 403 || before.status === 404, `got ${before.status}`);

  await grant(app, { module: 'M18', level: 'view', reason: 'Covering stores for a fortnight' });

  const lots = await call(app, 'GET', '/api/lots?limit=5', { as: 'logistics' });
  assert.equal(lots.status, 200, 'the granted module opens');

  // Purchase is the same area and a different module. Still shut.
  const po = await call(app, 'GET', '/api/purchase-orders?limit=5', { as: 'logistics' });
  assert.ok(po.status === 403 || po.status === 404, `purchase opened too: ${po.status}`);
});

test('a view grant does not become a write', async () => {
  const { app, store } = portal({ outOfPhase: [], seed: seed() });
  await grant(app, { module: 'M18', level: 'view', reason: 'Covering stores for a fortnight' });

  const write = await call(app, 'POST', '/api/lots/LOT-2611-A/state', {
    as: 'logistics', body: { to: 'in_use' },
  });
  assert.ok(write.status === 403 || write.status === 404, `a view grant wrote: ${write.status}`);
});

// --- the matrix ------------------------------------------------------------

test('the matrix is served with every role and every module', async () => {
  const { app, store } = portal({ outOfPhase: [], seed: seed() });
  const out = await call(app, 'GET', '/api/roles/matrix', { as: 'super' });
  assert.equal(out.status, 200);
  assert.equal(out.body.modules.length, MODULES.length);
  assert.ok(out.body.roles.length >= 15);
  for (const row of out.body.roles) {
    assert.equal(Object.keys(row.modules).length, MODULES.length);
  }
});

test('the access list says which modules this person can actually reach', async () => {
  const { app } = portal({ outOfPhase: [], seed: seed() });
  const { body } = await call(app, 'GET', '/api/users/u-10/access', { as: 'super' });

  const byModule = Object.fromEntries(body.modules.map((m) => [m.module, m]));

  // A planner's work never touches stock, so a grant there would raise the
  // capability and hand over a screen that answers "nothing here". The
  // server already refuses it; this flag is what lets the screen leave it
  // out of the list rather than offering a choice that is always refused.
  assert.equal(byModule.M18.reachable, false);

  // Cases are the work itself.
  assert.equal(byModule.M10.reachable, true);
});
