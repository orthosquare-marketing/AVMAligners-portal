// What each seat is offered, judged from inside it.
//
// Written 07-12-2026, after walking every login from its own sign-in screen
// and reading the menu each one gets. Gaurav's instruction was to sit in a
// role before touching it — "before entering to any role you understand the
// mindset of that role, what you would be needing" — and then take away what
// belongs to somebody else.
//
// A dispatcher's menu held eleven screens and two of them were the job. A
// logistics login could open a machine's calibration record. Quality could
// browse the packed boxes. None of it was dangerous; all of it was somebody
// else's work in the way of their own, which is how a portal stops being
// used.
//
// These are written as "this is offered, that is not" pairs rather than a
// list of absences, because an empty menu would pass a test that only
// checks for absence — and a seat with nothing on it is the worse fault.

import test from 'node:test';
import assert from 'node:assert/strict';

import { portal, call } from './harness.js';

const menuOf = async (app, as) => (await call(app, 'GET', '/api/me', { as })).body.menu.map((m) => m.key);

test('a dispatcher gets boxes, consignments and the case they hang on — not the factory', async () => {
  const { app } = portal();
  const keys = await menuOf(app, 'dispatch');

  // The job: pack it, hand it over, and know which case it is for.
  for (const kept of ['M20', 'M21', 'M10']) {
    assert.ok(keys.includes(kept), `${kept} is not on the dispatcher's menu`);
  }
  // The factory's and the laboratory's, every one of which was there until
  // today: treatment plans, print orders, batches, machines, quality check,
  // non-conformance, controlled documents.
  for (const gone of ['M11', 'M13', 'M14', 'M15', 'M16', 'M17', 'M25']) {
    assert.ok(!keys.includes(gone), `${gone} is still offered to the dispatcher`);
  }
});

test('logistics gets the parcels and nothing clinical', async () => {
  const { app } = portal();
  const keys = await menuOf(app, 'logistics');

  for (const kept of ['M20', 'M21']) {
    assert.ok(keys.includes(kept), `${kept} is not on the logistics menu`);
  }
  for (const gone of ['M10', 'M11', 'M13', 'M14', 'M15']) {
    assert.ok(!keys.includes(gone), `${gone} is still offered to logistics`);
  }
});

test('quality judges what was made, and does not pack or ship it', async () => {
  const { app } = portal();
  const keys = await menuOf(app, 'quality');

  // A result is written against a batch, and a machine out of calibration is
  // the commonest reason a batch is refused — so those stay.
  for (const kept of ['M16', 'M17', 'M25', 'M14', 'M15']) {
    assert.ok(keys.includes(kept), `${kept} is not on the quality menu`);
  }
  for (const gone of ['M13', 'M20', 'M21']) {
    assert.ok(!keys.includes(gone), `${gone} is still offered to quality`);
  }
});

test('the accountant is offered the money and the account it hangs on', async () => {
  const { app } = portal();
  const keys = await menuOf(app, 'accounts');

  for (const kept of ['M05', 'M06', 'M22', 'M23', 'M26']) {
    assert.ok(keys.includes(kept), `${kept} is not on the accountant's menu`);
  }
  // The onboarding build is Sales', the sales head's and Admin's four steps,
  // with no accounts step in it; packing a box is Dispatch's.
  for (const gone of ['M08', 'M20']) {
    assert.ok(!keys.includes(gone), `${gone} is still offered to Accounts`);
  }
});

test('no seat is left with nothing to open', async () => {
  // The guard on the test above. Every one of these trims subtracts, and a
  // list that subtracted too much would pass every assertion of absence
  // while leaving somebody staring at a home screen with no way out of it.
  const { app } = portal();
  for (const who of ['dispatch', 'logistics', 'quality', 'accounts']) {
    const keys = await menuOf(app, who);
    // Two, not three: logistics hands parcels to a courier and chases them,
    // and boxes plus consignments is the whole of that. The number is a
    // floor against a list that subtracted everything, not a target.
    assert.ok(keys.length >= 2, `${who} has only ${keys.length} screen(s)`);
  }
});
