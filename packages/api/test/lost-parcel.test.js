// A parcel the courier cannot account for.
//
// Until 07-12-2026 a box had only two endings — delivered and returned — so
// one that simply stopped scanning had nowhere to go. It sat in transit for
// ever, the dentist was told it was on its way, and the cost of the
// courier's losses could not be put in front of the courier at renewal,
// because nothing counted them.
//
// Transit is ours to carry under the fit-and-remake SOP, so what this state
// is really for is making a remake attributable to the loss rather than to
// the factory — which is what keeps the factory's own failure rate honest.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { portal, call, SEED } from './harness.js';
import { LIFECYCLES } from '@avm/core';

const inTransit = {
  _id: 'bx-1', ref: 'CN-000001', partner_id: 'p-coastal', case_id: 'c-884',
  state: 'in_transit', waybill: 'SR123456789', courier: 'Shiprocket',
  created_at: new Date('2026-12-01'), created_by: 'u-20',
};

const seed = () => portal({ seed: { ...SEED, boxes: [inTransit] } });

test('the box lifecycle has somewhere for a lost parcel to go', () => {
  assert.ok(LIFECYCLES.box.states.includes('lost'),
    'a box that stops scanning still has nowhere to go');
});

test('dispatch marks a parcel lost, and has to say why', async () => {
  const { app, store } = seed();

  // A reason is not optional. "Lost" with nothing beside it tells the
  // courier nothing at renewal and tells the dentist nothing today.
  const silent = await call(app, 'POST', '/api/boxes/CN-000001/state', {
    as: 'dispatch', body: { to: 'lost' },
  });
  assert.equal(silent.status, 409, JSON.stringify(silent.body));

  const why = 'Last courier scan was the Bhiwandi hub on 03-12-2026, nothing since.';
  const r = await call(app, 'POST', '/api/boxes/CN-000001/state', {
    as: 'dispatch', body: { to: 'lost', reason: why },
  });
  assert.equal(r.status, 200, JSON.stringify(r.body));

  const row = store._data.boxes.find((b) => b.ref === 'CN-000001');
  assert.equal(row.state, 'lost');
  assert.equal(row.state_reason, why);
  // The waybill stays on it. It is what the claim is made against.
  assert.equal(row.waybill, 'SR123456789');
});

test('a delivered parcel is not lost', async () => {
  // Delivered has proof behind it. Losing it afterwards is a different
  // thing — a return, or a support matter — and quietly allowing the move
  // would let a delivered-and-signed-for box be claimed from the courier.
  const { app } = portal({
    seed: { ...SEED, boxes: [{ ...inTransit, state: 'delivered' }] },
  });
  const r = await call(app, 'POST', '/api/boxes/CN-000001/state', {
    as: 'dispatch', body: { to: 'lost', reason: 'Clinic says it never came.' },
  });
  assert.notEqual(r.status, 200, 'a delivered parcel was marked lost');
});

test('another partner cannot reach the parcel at all', async () => {
  const { app } = seed();
  const r = await call(app, 'POST', '/api/boxes/CN-000001/state', {
    as: 'partnerB', body: { to: 'lost', reason: 'walk test' },
  });
  assert.notEqual(r.status, 200, 'another partner moved a parcel that is not theirs');
  assert.notEqual(r.status, 403, 'answered 403, which confirms the parcel exists');
});
