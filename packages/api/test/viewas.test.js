// Viewing the portal as a role.
//
// The feature is small; the promise behind it is not. These tests are mostly
// about the promise: that a role view can read and can never write, that it
// borrows nothing personal, and that only one role may use it at all.

import test from 'node:test';
import assert from 'node:assert/strict';

import { viewAs, viewableRoles, MAY_VIEW_AS } from '@avm/core';
import { portal, call } from './harness.js';

const seed = () => portal();
const as = (role) => ({ 'x-view-as': role });

test('only the Super Admin may look through a role', () => {
  assert.equal(MAY_VIEW_AS, 'super_admin');
  for (const role of ['admin', 'management', 'sales_program_head', 'partner', 'dentist']) {
    const r = viewAs({ id: 'u-1', role }, 'sales_member');
    assert.ok(!r.ok, `${role} was allowed to view as another role`);
    assert.match(r.reason, /Only the Super Admin/);
  }
});

test('a role view borrows the role and nothing personal', () => {
  const sa = {
    id: 'u-1', name: 'Gaurav', email: 'g@example.com', role: 'super_admin', level: 100,
    grants: [{ module: 'M05', level: 'write' }],
    partner_id: 'p-1', dentist_id: 'd-1', territories: ['West'], stations: ['trim-1'],
  };
  const r = viewAs(sa, 'partner');
  assert.ok(r.ok);

  // The role and its floor are taken...
  assert.equal(r.user.role, 'partner');
  assert.equal(r.user.level, 20);

  // ...and everything that belongs to a person is left behind. A grant is
  // given to somebody, so a view of a role must not carry one, or he would
  // be looking at a partner who can do things no partner can.
  assert.deepEqual(r.user.grants, []);
  assert.equal(r.user.partner_id, null);
  assert.equal(r.user.dentist_id, null);
  assert.deepEqual(r.user.territories, []);
  assert.deepEqual(r.user.stations, []);

  // With nobody holding the role there is nothing to stand in for, and the
  // screen is told so rather than shown an empty table with no explanation.
  assert.equal(r.personal, true);
  assert.equal(r.standingIn, null);
  assert.equal(viewAs(sa, 'admin').personal, false);
});

test('a view of a personal role stands in a real holder\'s shoes, for reading', () => {
  const sa = { id: 'u-1', name: 'Gaurav', role: 'super_admin', level: 100 };
  const holder = {
    id: 'u-9', name: 'Dr. Meera Rao', dentist_id: 'd-7',
    partner_id: 'p-3', territories: ['South'], stations: [],
  };

  const r = viewAs(sa, 'dentist', holder);
  assert.ok(r.ok);

  // The scope is built from who you are, so a view that is nobody sees
  // nothing. These four fields are the whole of "who you are" to scope.js,
  // and the id is the one that makes "my leads" and "my chair" mean anything.
  assert.equal(r.user.id, 'u-9');
  assert.equal(r.user.dentist_id, 'd-7');
  assert.equal(r.user.partner_id, 'p-3');
  assert.deepEqual(r.user.territories, ['South']);

  // The role is still the role's. Standing in somebody's shoes is not
  // becoming them: what they may do comes from the login, and a grant given
  // to that person personally is still not borrowed.
  assert.equal(r.user.role, 'dentist');
  assert.deepEqual(r.user.grants, []);

  // And the banner can name whose book is on the screen.
  assert.deepEqual(r.standingIn, { id: 'u-9', name: 'Dr. Meera Rao' });

  // A role that reads the whole business has nobody to stand in for: it
  // reads the same book whoever holds it.
  const wide = viewAs(sa, 'admin', holder);
  assert.equal(wide.standingIn, null);
  assert.equal(wide.user.dentist_id, null);
});

test('there is no view of a role that does not exist, nor of your own', () => {
  const sa = { id: 'u-1', role: 'super_admin' };
  assert.ok(!viewAs(sa, 'chief_dentist').ok);
  assert.ok(!viewAs(sa, '').ok);
  assert.ok(!viewAs(sa, undefined).ok);
  assert.match(viewAs(sa, 'super_admin').reason, /already hold/);
  assert.ok(!viewableRoles().some((r) => r.key === 'super_admin'));
});

test('the menu he sees is the role\'s own menu, built by the same function', async () => {
  const { app } = seed();

  const mine = await call(app, 'GET', '/api/me', { as: 'super' });
  const theirs = await call(app, 'GET', '/api/me', { as: 'super', headers: as('partner') });
  const real = await call(app, 'GET', '/api/me', { as: 'partnerA' });

  assert.equal(theirs.status, 200);
  assert.equal(theirs.body.me.role, 'partner');

  // The same menu a partner signing in for themselves would get. Not a copy
  // with items hidden — the same list, from the same function.
  const keys = (b) => b.menu.map((m) => `${m.key}:${m.level}`).sort();
  assert.deepEqual(keys(theirs.body), keys(real.body));
  assert.notDeepEqual(keys(theirs.body), keys(mine.body));

  // And it says, on the record, who is really looking.
  assert.equal(theirs.body.viewing_as.role, 'partner');
  assert.equal(theirs.body.viewing_as.personal, true);
  assert.equal(theirs.body.viewing_as.really.role, 'super_admin');
});

test('nothing can be changed from inside a role view', async () => {
  const { app, store } = seed();
  const before = JSON.stringify(store._data.partners);

  // The Super Admin can do this for real. Inside a view he cannot, and the
  // refusal happens before the route, so it does not depend on the route.
  const write = await call(app, 'POST', '/api/partners', {
    as: 'super',
    headers: as('admin'),
    body: { name: 'Ghost Dental', engagements: [{ kind: 'distributor' }], territory: 'West' },
  });
  assert.equal(write.status, 403);
  assert.equal(write.body.code, 'VIEWING_AS');
  assert.match(write.body.error, /viewing the portal as Admin/);

  // Including a state move, which is the one that would have carried
  // somebody else's name into a lifecycle.
  const move = await call(app, 'POST', '/api/partners/CP-0001/state', {
    as: 'super', headers: as('admin'), body: { to: 'proposed' },
  });
  assert.equal(move.status, 403);
  assert.equal(move.body.code, 'VIEWING_AS');

  assert.equal(JSON.stringify(store._data.partners), before);
});

test('a role view cannot read past the role it is looking through', async () => {
  const { app } = seed();

  // Business Development holds no access to the factory. Looking through
  // that role, neither does he — the rules cannot tell they are being
  // looked through, which is the whole design.
  const factory = await call(app, 'GET', '/api/batches', {
    as: 'super', headers: as('bizdev'),
  });
  assert.ok([403, 404, 503].includes(factory.status), `got ${factory.status}`);

  // And as himself he can.
  const mine = await call(app, 'GET', '/api/batches', { as: 'super' });
  assert.ok(mine.status === 200 || mine.status === 503, `got ${mine.status}`);
});

test('a role tied to one person shows that person\'s book, and says whose', async () => {
  const { app } = seed();

  // The point of the whole feature (04-12-2026): a partner's records are
  // scoped by which partner they are, so a view that is nobody used to show
  // empty tables — which answered nothing, since the question was always
  // "what does this role actually see". It now stands in a real holder's
  // shoes, and what comes back is exactly what that holder gets.
  const viewed = await call(app, 'GET', '/api/cases', {
    as: 'super', headers: as('partner'),
  });
  const theirs = await call(app, 'GET', '/api/cases', { as: 'partnerA' });
  assert.equal(viewed.status, 200);
  assert.ok(viewed.body.rows.length > 0, 'the view is empty');
  assert.deepEqual(
    viewed.body.rows.map((r) => r.ref).sort(),
    theirs.body.rows.map((r) => r.ref).sort(),
  );

  // Narrower than his own book, which is the half that proves the view is
  // the role's and not a relabelled Super Admin.
  const mine = await call(app, 'GET', '/api/cases', { as: 'super' });
  assert.ok(viewed.body.rows.length < mine.body.rows.length);

  // And the banner is given the name, because a screenshot of somebody's own
  // patients must say whose they are.
  const me = await call(app, 'GET', '/api/me', { as: 'super', headers: as('partner') });
  assert.ok(me.body.menu.length > 0);
  assert.equal(me.body.viewing_as.personal, true);
  assert.ok(me.body.viewing_as.standing_in?.name, 'the banner has no name to show');

  // A role that reads the whole business reads it here too.
  const wide = await call(app, 'GET', '/api/cases', { as: 'super', headers: as('management') });
  assert.equal(wide.status, 200);
  assert.ok(wide.body.rows.length > 0);
});

test('every personal role shows exactly what its holder sees', async () => {
  const { app } = seed();

  // The guard behind the whole feature. Each pair is a role view and the
  // login it should be standing in for, and the rule is that the two return
  // the same rows — not similar, the same. A scope that the view borrowed
  // badly (the id but not the chair, say) shows up here as a difference
  // rather than as a screen somebody opens in six months.
  // Which holder it stands in for is the portal's choice, not this test's —
  // two dentists hold the role here. So the test asks who it picked and
  // compares against that person, which is the claim that actually matters
  // and does not break the day somebody reorders the seed.
  const pairs = [
    ['partner', '/api/cases', { 'Coastal Dental Supplies': 'partnerA' }],
    ['dentist', '/api/cases', { 'Dr. Meera S.': 'dentist', 'Dr. Other': 'dentistB' }],
    ['sales_member', '/api/leads', { 'Sales Member': 'salesMember' }],
    ['bizdev', '/api/leads', { 'Call Centre': 'bizdev' }],
  ];

  let proved = 0;
  for (const [role, path, logins] of pairs) {
    const me = await call(app, 'GET', '/api/me', { as: 'super', headers: as(role) });
    const name = me.body.viewing_as?.standing_in?.name;
    assert.ok(name, `${role} stood in for nobody`);
    const login = logins[name];
    assert.ok(login, `${role} stood in for ${name}, who is not in this seed`);

    const viewed = await call(app, 'GET', path, { as: 'super', headers: as(role) });
    const real = await call(app, 'GET', path, { as: login });
    assert.equal(viewed.status, real.status, `${role}: ${viewed.status} vs ${real.status}`);
    if (real.status !== 200) continue;
    assert.deepEqual(
      viewed.body.rows.map((r) => r.ref).sort(),
      real.body.rows.map((r) => r.ref).sort(),
      `${role} sees a different book from ${login}`,
    );
    if (real.body.rows.length) proved += 1;
  }

  // Two empty lists are also deepEqual, so a seed that stopped carrying
  // leads or cases would let every line above pass while proving nothing.
  assert.ok(proved >= 2, `only ${proved} of these roles had anything to compare`);
});

test('a role nobody holds is still empty, and the picker says so first', async () => {
  const { app } = seed();

  // Nothing is invented to fill the screen. Where no login holds the role,
  // the view falls back to the role's bare floor and the tables are empty —
  // the honest answer, and the picker gives it before he picks rather than
  // after.
  const list = await call(app, 'GET', '/api/view-as', { as: 'super' });
  assert.equal(list.status, 200);

  const held = Object.fromEntries(list.body.roles.map((r) => [r.key, r.held]));
  assert.equal(held.partner, true, 'the seed has a partner login');

  const nobody = list.body.roles.find((r) => r.personal && r.held === false);
  if (nobody) {
    const me = await call(app, 'GET', '/api/me', { as: 'super', headers: as(nobody.key) });
    assert.equal(me.body.viewing_as.standing_in, null);
    assert.equal(me.body.viewing_as.personal, true);
  }
});

test('nobody but the Super Admin gets a view, however they ask', async () => {
  const { app } = seed();
  const sneak = await call(app, 'GET', '/api/me', { as: 'admin', headers: as('super_admin') });
  assert.equal(sneak.status, 403);

  const sideways = await call(app, 'GET', '/api/me', { as: 'salesMember', headers: as('admin') });
  assert.equal(sideways.status, 403);

  const list = await call(app, 'GET', '/api/view-as', { as: 'admin' });
  assert.equal(list.status, 403);
});

test('starting a view is written in the audit trail, under his own name', async () => {
  const { app, store } = seed();
  const { status } = await call(app, 'POST', '/api/view-as', {
    as: 'super', body: { role: 'sales_program_head' },
  });
  assert.equal(status, 200);

  const row = store.events.at(-1);
  assert.equal(row.action, 'session.view_as');
  assert.equal(row.entity_ref, 'sales_program_head');
  assert.equal(row.actor_role, 'super_admin');

  // Switching straight to another role works while the header is still set,
  // because leaving a view must never depend on the screen remembering to
  // take the header off first.
  const swap = await call(app, 'POST', '/api/view-as', {
    as: 'super', headers: as('sales_program_head'), body: { role: 'planner' },
  });
  assert.equal(swap.status, 200, JSON.stringify(swap.body));
  assert.equal(store.events.at(-1).entity_ref, 'planner');
});
