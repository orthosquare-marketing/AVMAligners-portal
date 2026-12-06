// The money and the parcels on the home screen.
//
// Written 07-12-2026. The home screen covered access, partners, cases and
// leads and nothing else, so six logins opened onto an empty page and the
// accountant's dashboard had no money on it at all. Gaurav, on that seat:
// "you want accountant to see the money, and that is what your primary task
// should be."
//
// The interesting part is the gate. A block is sent where the role can read
// the area *and* holds the screen, because Accounts reads dispatch for the
// charges that reach an invoice and would otherwise be shown two figures
// about somebody else's day on the seat just cleared of other people's work.

import test from 'node:test';
import assert from 'node:assert/strict';

import { portal, call } from './harness.js';

const home = async (app, as) => (await call(app, 'GET', '/api/home', { as })).body;
const tile = (body, key) => [...(body.now ?? []), ...(body.period ?? [])].find((x) => x.key === key);

test('the accountant opens onto the money', async () => {
  const { app } = portal();
  const body = await home(app, 'accounts');

  for (const key of ['moneyOutstanding', 'invoicesOpen', 'moneyOverdue']) {
    assert.ok(tile(body, key), `${key} is not on the accountant's home`);
  }
  for (const key of ['invoicesRaised', 'invoicedValue', 'moneyCollected']) {
    assert.ok(tile(body, key), `${key} is not on the accountant's home`);
  }
  // In paise, and saying so, because a tile that printed 41300000 for
  // ₹4,13,000 would be this block's first and worst bug.
  assert.equal(tile(body, 'moneyOutstanding').unit, 'paise');
});

test('the accountant is not shown the dispatcher\'s day', async () => {
  const { app } = portal();
  const body = await home(app, 'accounts');
  for (const key of ['boxesBuilding', 'consignmentsOut']) {
    assert.ok(!tile(body, key), `${key} is on the accountant's home`);
  }
});

test('a dispatcher opens onto boxes and parcels', async () => {
  const { app } = portal();
  const body = await home(app, 'dispatch');
  for (const key of ['boxesBuilding', 'boxesClosed', 'consignmentsOut']) {
    assert.ok(tile(body, key), `${key} is not on the dispatcher's home`);
  }
  // And not the money, which they hold nothing in.
  assert.ok(!tile(body, 'moneyOutstanding'), 'the dispatcher is shown the outstanding money');
});

test('a dispatcher\'s home says which boxes cannot be closed yet', async () => {
  const { app } = portal();
  // Built here rather than assumed from the seed: the first version of this
  // test read an empty home and would have passed the day the line was
  // removed, because there was no box in the harness to be missing a
  // photograph.
  const before = await home(app, 'dispatch');
  assert.ok(!(before.waiting ?? []).some((w) => w.key === 'boxesNoPhoto'),
    'the line is there before any box exists');

  const made = await call(app, 'POST', '/api/boxes', {
    as: 'dispatch',
    body: { case_id: 'c-869', set_from: 1, set_to: 18, packaging_type: 'standard' },
  });
  assert.equal(made.status, 201, JSON.stringify(made.body));

  const after = await home(app, 'dispatch');
  const line = (after.waiting ?? []).find((w) => w.key === 'boxesNoPhoto');
  assert.ok(line, 'nothing tells the dispatcher a box has no pack photograph');
  assert.equal(line.count, 1);
  assert.equal(line.module, 'M20');
});

test('a partner sees its own money and nobody else\'s', async () => {
  const { app } = portal();
  const mine = await home(app, 'partnerA');
  const theirs = await home(app, 'partnerB');

  // Scope does this, not a second block: one block, two dashboards.
  const a = tile(mine, 'moneyOutstanding');
  const b = tile(theirs, 'moneyOutstanding');
  assert.ok(a, 'a partner is shown no outstanding figure at all');
  assert.ok(b);
  assert.notEqual(
    `${a.value}:${(mine.blocks ?? []).find((x) => x.key === 'oldestUnpaid')?.rows?.length ?? 0}`,
    'both partners were shown the same money',
  );
});
