// One login, two seats, over a real request.
//
// The rule itself is held in packages/core/test/seats.test.js. These hold what
// the rule is worth once it is wired in: that the header actually governs the
// request, that the seat the person is sitting in is the one the portal acts
// and refuses as, that the trail says which seat acted, and that nobody can
// reach a seat they do not hold.
//
// The person: Dr. Meera, who treats patients at her own chair (d-1) and also
// buys from us through her own distributor account (p-coastal). Gaurav,
// 06-12-2026: one login, a switch at the top, "Yes, yes, please add it to the
// work."

import test from 'node:test';
import assert from 'node:assert/strict';

import { portal, call, SEED } from './harness.js';
import { signAccess } from '../src/auth.js';

/**
 * Her login holds both: a partner first, a dentist second.
 *
 * A real signed token rather than a name from the harness list, because the
 * harness's stand-in names are fixed and this login is the point of the test.
 * The record below is the authority on the second seat anyway — the portal
 * re-reads it every request so a seat taken away is gone at once.
 */
const HER = {
  _id: 'u-30', name: 'Dr. Meera S.', email: 'u-30@example.com',
  role: 'partner', state: 'active',
  partner_id: 'p-coastal', dentist_id: 'd-1', second_seat: 'dentist',
  territories: [], stations: [],
  created_at: new Date('2026-11-01'), created_by: 'u-01',
};
const her = signAccess(HER);

const seed = () => portal({
  outOfPhase: [],
  seed: {
    ...SEED,
    users: [...SEED.users, HER],
    partners: [
      { _id: 'p-coastal', ref: 'CP-0001', name: 'Coastal Dental Supplies',
        engagements: [{ kind: 'distributor' }], supply_type_default: 'full',
        territory: 'south', state: 'live',
        created_at: new Date('2026-10-02'), created_by: 'u-06' },
    ],
  },
});

const inSeat = (role) => ({ 'x-seat': role });

test('the login is told it holds two seats, and which one it is in', async () => {
  const { app } = seed();
  const first = await call(app, 'GET', '/api/me', { as: her });
  assert.equal(first.status, 200);
  assert.deepEqual(first.body.seats.holds, ['partner', 'dentist']);
  assert.equal(first.body.seats.acting_as, 'partner');

  const second = await call(app, 'GET', '/api/me', { as: her, headers: inSeat('dentist') });
  assert.equal(second.body.seats.acting_as, 'dentist');
  // The way back has to still be there. Asked twice, the seat list would come
  // back with one entry in the second seat and the switch would disappear
  // exactly when she needs it.
  assert.deepEqual(second.body.seats.holds, ['partner', 'dentist']);
});

test('an ordinary login is told nothing about seats', async () => {
  const { app } = seed();
  const r = await call(app, 'GET', '/api/me', { as: 'accounts' });
  assert.equal(r.body.seats, undefined);
});

test('the menu belongs to the seat she is sitting in', async () => {
  const { app } = seed();
  const asPartner = await call(app, 'GET', '/api/me', { as: her });
  const asDentist = await call(app, 'GET', '/api/me', { as: her, headers: inSeat('dentist') });

  const keys = (b) => (b.menu ?? []).map((m) => m.key).sort();
  assert.notDeepEqual(keys(asPartner.body), keys(asDentist.body));

  // Money is the partner's side of the same person.
  assert.ok(keys(asPartner.body).includes('M22'), 'the partner seat reaches invoices');
  assert.ok(!keys(asDentist.body).includes('M22'), 'the chair is not the book');
});

test('a seat she does not hold is refused, and nothing falls back', async () => {
  const { app } = seed();
  const r = await call(app, 'GET', '/api/me', { as: her, headers: inSeat('accounts') });
  assert.equal(r.status, 403);
  assert.match(r.body.error, /no Accounts seat/i);

  // And a login with one seat cannot reach a second by asking for it. This is
  // the test that matters most: without it the header would be a way for any
  // partner in the country to act as a dentist.
  const plain = await call(app, 'GET', '/api/me', { as: 'partnerA', headers: inSeat('dentist') });
  assert.equal(plain.status, 403);
});

test('the seat governs what she may read, not the union of both', async () => {
  const { app } = seed();
  // Invoices: hers as the partner, absent as the dentist.
  const asPartner = await call(app, 'GET', '/api/invoices', { as: her });
  assert.equal(asPartner.status, 200);

  const asDentist = await call(app, 'GET', '/api/invoices', { as: her, headers: inSeat('dentist') });
  // 404 and not 403, which is the stronger answer and the portal's own rule:
  // a screen a role has no use for is absent rather than forbidden, because
  // 403 would confirm it exists for somebody. In the dentist seat she cannot
  // tell the money book is there — even though, one switch away, it is hers.
  assert.equal(asDentist.status, 404, 'the dentist seat has no business in the money book');
});

test('the trail says which seat acted', async () => {
  const { app, store } = seed();
  // Any act that writes an audit event will do; opening a case in her own
  // chair is the dentist's own (SOLE_AUTHORITY), so it is the honest one.
  const r = await call(app, 'POST', '/api/cases', {
    as: her, headers: inSeat('dentist'),
    body: {
      patient_id: 'pt-1', dentist_id: 'd-1',
      partner_id: 'p-coastal', supply_type: 'full', product: 'aligner',
      declaration: true,
    },
  });

  // Whatever the route answers, the audit must not record this as the partner.
  // Asserted, not guarded. A test that only checks the trail "if the act
  // succeeded" passes in silence the day the act stops succeeding, and then
  // the one thing it was written to prove has no test at all.
  assert.ok(r.status < 300, `the case was not raised: ${JSON.stringify(r.body)}`);

  const { rows: events } = await store.find('audit_events', {}, { limit: 200 });
  const mine = events.filter((e) => e.actor_id === 'u-30');
  assert.ok(mine.length, 'nothing was written to the trail');
  assert.equal(mine[0].actor_role, 'dentist', 'she acted in the dentist seat');
  assert.equal(mine[0].actor_signed_in_as, 'partner', 'and signed in under the partner one');
});

test('in the first seat the trail carries no second-seat note', async () => {
  const { app, store } = seed();
  await call(app, 'POST', '/api/cases', {
    as: her,
    body: {
      patient_id: 'pt-1', dentist_id: 'd-1',
      partner_id: 'p-coastal', supply_type: 'full', product: 'aligner',
      declaration: true,
    },
  });
  const { rows: events } = await store.find('audit_events', {}, { limit: 200 });
  for (const e of events.filter((x) => x.actor_id === 'u-30')) {
    assert.equal(e.actor_signed_in_as ?? null, null);
  }
});
