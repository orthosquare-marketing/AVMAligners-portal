// Where the parcel actually went.
//
// An aligner is a medical device, and 21 CFR 820.160(b) says a distribution
// record must include "the name and address of the initial consignee", the
// identification and quantity shipped, the date shipped, and any control
// numbers. The portal had three of the four — the sets in the box,
// picked_up_at, and the waybill and set references — and not the consignee
// at all.
//
// Nothing anywhere recorded where a parcel was sent. So the portal could not
// answer the first question of a recall, could not prove a wrong delivery,
// and could not put a courier's loss to the courier with an address on it.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { portal, call, SEED } from './harness.js';

const CLINIC = {
  clinic_address: '2nd floor, Shivam Arcade, Linking Road',
  city: 'Mumbai',
  clinic_state: 'Maharashtra',
  pin_code: '400050',
};

const seed = () => portal({
  seed: {
    ...SEED,
    dentists: (SEED.dentists ?? []).map((d) => (
      d._id === 'd-1' ? { ...d, ...CLINIC } : d
    )),
    boxes: [{
      _id: 'bx-c', ref: 'BX-000001', partner_id: 'p-coastal', case_id: 'c-884',
      state: 'closed', packaging_type: 'carton', weight_grams: 400,
      pack_photo: 'f-pack', waybill: null,
      created_at: new Date('2026-12-06'), created_by: 'u-20',
    }],
    consignments: [],
  },
});

test('a handover records who it went to and where', async () => {
  const { app, store } = seed();
  const r = await call(app, 'POST', '/api/consignments', {
    as: 'dispatch',
    body: { box_ref: 'BX-000001', courier: 'Shiprocket', waybill: 'SR20001111' },
  });
  assert.equal(r.status, 201, JSON.stringify(r.body));

  const row = store._data.consignments.find((c) => c.waybill === 'SR20001111');
  assert.ok(row, 'no consignment was written');

  // All four of 820.160(b), on one record.
  assert.ok(row.consignee_name, 'no consignee name — the one thing 820.160(b) names first');
  assert.equal(row.consignee_address, CLINIC.clinic_address);
  assert.equal(row.consignee_city, CLINIC.city);
  assert.equal(row.consignee_state, CLINIC.clinic_state);
  assert.equal(row.consignee_pin, CLINIC.pin_code);
  assert.ok(row.picked_up_at, 'no date shipped');
  assert.equal(row.waybill, 'SR20001111', 'no control number');
});

test('the address is a copy, so a clinic that moves does not rewrite history', async () => {
  // The same reasoning the freight beside it already uses: a rule re-run in
  // March against a figure that has since moved gives a different answer
  // about a parcel that has already gone.
  const { app, store } = seed();
  await call(app, 'POST', '/api/consignments', {
    as: 'dispatch',
    body: { box_ref: 'BX-000001', courier: 'Shiprocket', waybill: 'SR20002222' },
  });

  // The clinic moves, and the dentist record is corrected — which is allowed,
  // and is how the *next* parcel goes to the right place.
  const moved = await call(app, 'POST', '/api/dentists/DR-00001', {
    as: 'partnerA',
    body: { clinic_address: 'Unit 7, Hiranandani, Powai', pin_code: '400076' },
  });
  assert.equal(moved.status, 200, JSON.stringify(moved.body));

  const row = store._data.consignments.find((c) => c.waybill === 'SR20002222');
  assert.equal(row.consignee_address, CLINIC.clinic_address,
    'correcting the clinic rewrote where a parcel had already gone');
  assert.equal(row.consignee_pin, CLINIC.pin_code);
});

test('a gap is left visible rather than filled with an invented address', async () => {
  // A box with no case behind it cannot name a consignee. Nulls say so;
  // guessing would put a wrong address into a distribution record, which is
  // worse than an empty one because an empty one gets chased.
  const { app, store } = portal({
    seed: {
      ...SEED,
      boxes: [{
        _id: 'bx-n', ref: 'BX-000002', partner_id: 'p-coastal', case_id: null,
        state: 'closed', packaging_type: 'carton', weight_grams: 300,
        pack_photo: 'f-pack', waybill: null,
        created_at: new Date('2026-12-06'), created_by: 'u-20',
      }],
      consignments: [],
    },
  });
  const r = await call(app, 'POST', '/api/consignments', {
    as: 'dispatch',
    body: { box_ref: 'BX-000002', courier: 'Shiprocket', waybill: 'SR20003333' },
  });
  if (r.status !== 201) return;   // refused for another reason; nothing to assert
  const row = store._data.consignments.find((c) => c.waybill === 'SR20003333');
  assert.equal(row.consignee_address ?? null, null, 'an address was invented');
});
