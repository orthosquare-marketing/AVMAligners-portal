// The home screen.
//
// Three things are worth holding down here, and they are the three that
// would quietly go wrong: that a figure is counted rather than kept, that a
// block a role may not read is absent rather than zero, and that scope still
// narrows a count the way it narrows the records behind it.

import test from 'node:test';
import assert from 'node:assert/strict';

import { MOUNTED } from '../src/routes/index.js';
import { portal, call, SEED } from './harness.js';

// The shared seed carries cases but no partner accounts, and two of these
// tests are about counting partners.
const seed = () => portal({
  seed: {
    ...SEED,
    partners: [
      {
        _id: 'p-coastal', ref: 'CP-0001', name: 'Coastal Dental Supplies',
        type: 'distributor', white_label: false, territory: 'south', city: 'Chennai',
        state: 'in_onboarding', reviewed_by: 'u-05', reviewed_at: new Date('2026-11-28'),
        gstin: '33AAAAA0000A1Z5', agreement: 'ag-1', nda: 'nda-1',
        credit_limit_paise: 0,
        created_at: new Date('2026-11-10'), created_by: 'u-06', owner_id: 'u-06',
      },
      {
        _id: 'p-northline', ref: 'CP-0002', name: 'Northline Dental',
        type: 'distributor', white_label: false, territory: 'west', city: 'Pune',
        state: 'live', reviewed_by: 'u-05', reviewed_at: new Date('2026-11-20'),
        gstin: '27BBBBB0000B1Z5', agreement: 'ag-2', nda: 'nda-2',
        credit_limit_paise: 0,
        created_at: new Date('2026-11-05'), created_by: 'u-06', owner_id: 'u-06',
      },
    ],
  },
});
const tile = (body, key) => body.tiles.find((t) => t.key === key);
const waiting = (body, key) => body.waiting.find((w) => w.key === key);

test('every figure is counted, never kept', async () => {
  const { app } = seed();

  const before = await call(app, 'GET', '/api/home', { as: 'super' });
  const was = tile(before.body, 'partnersLive').value;

  // Nothing updates a total anywhere, because there is no total to update:
  // the next read counts the rows again. This is the one screen most tempted
  // to keep a second copy of a number, which is why it has a test saying it
  // does not.
  await call(app, 'POST', '/api/partners/CP-0001/state', {
    as: 'programHead', body: { to: 'proposed' },
  });
  await call(app, 'POST', '/api/partners/CP-0001/state', { as: 'admin', body: { to: 'live' } });

  const after = await call(app, 'GET', '/api/home', { as: 'super' });
  assert.equal(tile(after.body, 'partnersLive').value, was + 1);
});

test('what is waiting on you comes before any count', async () => {
  const { app } = seed();
  const { status, body } = await call(app, 'GET', '/api/home', { as: 'admin' });
  assert.equal(status, 200);

  // The decision of 03-12-2026, as a shape rather than a layout note: the
  // response puts the queue first, so no screen can quietly reorder it.
  assert.ok(Array.isArray(body.waiting));
  assert.deepEqual(Object.keys(body), ['role', 'on', 'waiting', 'tiles', 'blocks']);

  await call(app, 'POST', '/api/partners/CP-0001/state', {
    as: 'programHead', body: { to: 'proposed' },
  });
  const after = await call(app, 'GET', '/api/home', { as: 'admin' });
  const w = waiting(after.body, 'partnersToMakeLive');
  assert.equal(w.count, 1);
  // And it says which screen deals with it, by the spine's own key, so the
  // home screen needs no second map of what lives where.
  assert.equal(w.module, 'M08');
});

test('a block a role may not read is absent, not zero', async () => {
  const { app } = seed();

  const admin = await call(app, 'GET', '/api/home', { as: 'admin' });
  assert.ok(tile(admin.body, 'logins'), 'Admin reads access');

  // The program head holds nothing in access. A zero would still be a
  // number — it would tell her how many logins exist, through a screen that
  // refuses her the records. Absent is the only honest answer.
  const hers = await call(app, 'GET', '/api/home', { as: 'programHead' });
  assert.equal(tile(hers.body, 'logins'), undefined);
  assert.equal(tile(hers.body, 'signedInToday'), undefined);
  assert.equal(tile(hers.body, 'failedToday'), undefined);
  assert.ok(!hers.body.blocks.some((b) => b.key === 'recentAccess'));

  // What she does hold still arrives.
  assert.ok(tile(hers.body, 'partnersLive'));
});

test('scope narrows a count the way it narrows the records', async () => {
  const { app } = seed();

  const all = await call(app, 'GET', '/api/home', { as: 'super' });
  const theirs = await call(app, 'GET', '/api/home', { as: 'partnerA' });

  // A partner's home counts a partner's own book. The numbers come from the
  // same query the records come from, so there is no second rule here to
  // get out of step with scope.js.
  const mine = tile(theirs.body, 'casesThisMonth').value;
  const every = tile(all.body, 'casesThisMonth').value;
  assert.ok(mine > 0, 'the partner has cases');
  assert.ok(mine < every, `partner ${mine} should be fewer than all ${every}`);

  const rows = await call(app, 'GET', '/api/cases', { as: 'partnerA' });
  assert.ok(rows.body.rows.length >= mine);
});

test('signing out of the portal does not leave a home behind', async () => {
  const { app } = seed();
  const { status } = await call(app, 'GET', '/api/home', {});
  assert.equal(status, 401);
});

test('the routes are mounted from one list', async () => {
  const { app } = seed();

  // This list used to be written out three times — server, dev portal and
  // this harness — and drifted the first time anybody added a route. The
  // harness being one of the three was the dangerous part: a route left out
  // of it had no tests, and nothing failed to say so.
  //
  // Now there is one list. This reads what the harness actually mounted and
  // holds it against that list, so a route added to one and not the other
  // fails here rather than in six months.
  const mounted = (app._router?.stack ?? app.router?.stack ?? [])
    .filter((l) => l.regexp && l.name === 'router')
    .map((l) => l.regexp.source);

  for (const path of MOUNTED) {
    const found = mounted.some((src) => src.includes(path.replace(/\//g, '\\/')));
    assert.ok(found, `${path} is in the list but not mounted`);
  }
  assert.equal(mounted.length, MOUNTED.length,
    `${mounted.length} routers mounted, ${MOUNTED.length} in the list`);
});
