// Correcting an honest mistake.
//
// Gaurav, 07-12-2026: "humans they generally do mistakes and making mistakes
// is the nature of human... if there is a spelling mistake, or an upload
// which already did but never committed, or if that has to be changed before
// any other party is getting on that — that is doable if that is not causing
// any harm."
//
// Held to 21 CFR 11.10(e): the trail records every change and a change must
// not obscure what was recorded before it. So the test is not whether a
// record matters — the ones that matter most have the best trails — it is
// whether the original is kept.
//
// These tests are mostly about the line: what may be put right, what may not,
// and that the before survives either way.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { portal, call, upload, SEED } from './harness.js';

const seed = () => portal();

// --- a case ---------------------------------------------------------------

test('a dentist corrects a typo on their own case, and the trail keeps both', async () => {
  const { app, store } = seed();
  const before = store._data.cases.find((c) => c.ref === 'AVM-2026-0884').rx.chief_concern;

  const r = await call(app, 'POST', '/api/cases/AVM-2026-0884', {
    as: 'dentist',
    body: { rx: { chief_concern: 'Crowding, lower anteriors', aligners_expected: 24 } },
  });
  assert.equal(r.status, 200, JSON.stringify(r.body));

  const row = store._data.cases.find((c) => c.ref === 'AVM-2026-0884');
  assert.equal(row.rx.chief_concern, 'Crowding, lower anteriors');

  // 11.10(e): the change must not obscure what was there before it.
  const event = (store._data.audit_events ?? []).find((e) => e.action === 'case.update');
  assert.ok(event, 'a case was corrected with nothing in the trail');
  assert.equal(event.before.rx.chief_concern, before,
    'the trail does not say what it used to say');
});

test('the declaration cannot be amended into existence later', async () => {
  // It is the dentist affirming, on a date and under their own login, that
  // the details and the consent are right. A moment is not editable.
  const { app, store } = seed();
  const was = store._data.cases.find((c) => c.ref === 'AVM-2026-0901').declaration ?? false;

  const r = await call(app, 'POST', '/api/cases/AVM-2026-0901', {
    as: 'dentist', body: { declaration: true },
  });
  // Either refused outright, or the field is simply not accepted — but it
  // must never end up true by way of an edit.
  const row = store._data.cases.find((c) => c.ref === 'AVM-2026-0901');
  assert.equal(row.declaration ?? false, was,
    `a declaration was set by editing (status ${r.status})`);
});

test('a case is not edited once a plan has been approved on it', async () => {
  const { app } = portal({
    seed: {
      ...SEED,
      cases: SEED.cases.map((c) => (c._id === 'c-884' ? { ...c, state: 'approved' } : c)),
      plans: [
        { _id: 'pl-ok', case_id: 'c-884', case_ref: 'AVM-2026-0884', partner_id: 'p-coastal',
          dentist_id: 'd-1', version: 1, state: 'approved', planner_id: 'u-10',
          plan_file_id: 'f-x', upper_count: 20, lower_count: 18,
          created_at: new Date('2026-12-01'), created_by: 'u-10' },
      ],
    },
  });
  const r = await call(app, 'POST', '/api/cases/AVM-2026-0884', {
    as: 'dentist', body: { rx: { chief_concern: 'Changed after the seal' } },
  });
  assert.equal(r.status, 409, JSON.stringify(r.body));
  // And it says what to do instead, rather than only refusing.
  assert.match(r.body.error, /supersede/i);
});

test('another partner cannot correct a case that is not theirs', async () => {
  const { app } = seed();
  const r = await call(app, 'POST', '/api/cases/AVM-2026-0884', {
    as: 'partnerB', body: { rx: { chief_concern: 'Not mine to change' } },
  });
  assert.notEqual(r.status, 200, 'another partner edited a case');
  assert.notEqual(r.status, 403, 'answered 403, which confirms the case exists');
});

// --- an upload ------------------------------------------------------------

test('whoever uploaded a file may take it back, and the record of it stays', async () => {
  const { app, store } = seed();
  const up = await upload(app, '/api/files?kind=record&of=c-884', {
    as: 'dentist', bytes: Buffer.alloc(2048, 3),
    filename: 'wrong-patient.jpg', contentType: 'image/jpeg',
  });
  assert.equal(up.status, 201, JSON.stringify(up.body));
  const id = up.body._id;

  // A reason is required: "withdrawn" with nothing beside it tells the next
  // reader nothing about why the case is one record short.
  const silent = await call(app, 'POST', `/api/files/${id}/state`, {
    as: 'dentist', body: { to: 'withdrawn' },
  });
  assert.equal(silent.status, 409, JSON.stringify(silent.body));

  const r = await call(app, 'POST', `/api/files/${id}/state`, {
    as: 'dentist', body: { to: 'withdrawn', reason: 'Uploaded against the wrong patient.' },
  });
  assert.equal(r.status, 200, JSON.stringify(r.body));

  // The bytes go; the row stays. Nothing in this portal is deleted, and
  // 11.10(e) says a change must not obscure what came before.
  const row = store._data.files.find((f) => f._id === id);
  assert.ok(row, 'the file record was deleted rather than withdrawn');
  assert.equal(row.state, 'withdrawn');
  assert.equal(row.filename, 'wrong-patient.jpg', 'the record forgot what was uploaded');
  assert.ok(row.bytes_removed_at, 'the bytes were kept on a withdrawn file');
});

test('somebody else cannot withdraw your upload', async () => {
  const { app } = seed();
  const up = await upload(app, '/api/files?kind=record&of=c-884', {
    as: 'dentist', bytes: Buffer.alloc(1024, 4),
    filename: 'mine.jpg', contentType: 'image/jpeg',
  });
  assert.equal(up.status, 201, JSON.stringify(up.body));

  const r = await call(app, 'POST', `/api/files/${up.body._id}/state`, {
    as: 'partnerA', body: { to: 'withdrawn', reason: 'Tidying up.' },
  });
  assert.notEqual(r.status, 200, 'somebody else withdrew an upload that was not theirs');
});

// --- a mistyped waybill ---------------------------------------------------
//
// Walking every role for mistakes that ought to be fixable turned up that
// Dispatch could correct nothing at all. This is the one that bites: a
// waybill typed off a courier's label, one digit wrong, and no way back. The
// dentist is handed a number that follows somebody else's parcel, and the
// portal goes on insisting it is right — which is worse than a blank,
// because a wrong number is believed.

const shipped = {
  _id: 'cn-1', ref: 'CN-000009', partner_id: 'p-coastal', case_id: 'c-884',
  box_id: 'bx-9', courier: 'Shiprocket', waybill: 'SR12345678',
  picked_up_at: new Date('2026-12-05'), delivered_at: null,
  created_at: new Date('2026-12-05'), created_by: 'u-20',
};

test('dispatch corrects a mistyped waybill, and the trail keeps the wrong one', async () => {
  const { app, store } = portal({ seed: { ...SEED, consignments: [shipped] } });

  // A reason is required. "Changed the waybill" with nothing beside it is
  // the kind of edit that makes a trail worth less than no trail.
  const silent = await call(app, 'POST', '/api/consignments/CN-000009/waybill', {
    as: 'dispatch', body: { waybill: 'SR12345679' },
  });
  assert.equal(silent.status, 400, JSON.stringify(silent.body));

  const r = await call(app, 'POST', '/api/consignments/CN-000009/waybill', {
    as: 'dispatch',
    body: { waybill: 'SR12345679', reason: 'Last digit typed wrong off the label.' },
  });
  assert.equal(r.status, 200, JSON.stringify(r.body));

  const row = store._data.consignments.find((c) => c.ref === 'CN-000009');
  assert.equal(row.waybill, 'SR12345679');

  // 11.10(e): the correction must not obscure what was recorded before it.
  const event = (store._data.audit_events ?? []).find((e) => e.action === 'consignment.waybill');
  assert.ok(event, 'a waybill was corrected with nothing in the trail');
  assert.equal(event.before.waybill, 'SR12345678');
  assert.equal(event.after.waybill, 'SR12345679');
});

test('a waybill that belongs to another parcel is refused', async () => {
  // The one correction with a privacy edge: a waybill on somebody else's
  // consignment would show one partner the movements of another's parcel.
  const { app } = portal({
    seed: {
      ...SEED,
      consignments: [shipped, { ...shipped, _id: 'cn-2', ref: 'CN-000010', waybill: 'SR99999999' }],
    },
  });
  const r = await call(app, 'POST', '/api/consignments/CN-000009/waybill', {
    as: 'dispatch', body: { waybill: 'SR99999999', reason: 'Typed the wrong one.' },
  });
  assert.equal(r.status, 409, JSON.stringify(r.body));
  assert.match(r.body.error, /another consignment/i);
});

test('a delivered parcel keeps the waybill it was delivered against', async () => {
  const { app } = portal({
    seed: {
      ...SEED,
      consignments: [{ ...shipped, delivered_at: new Date('2026-12-06') }],
    },
  });
  const r = await call(app, 'POST', '/api/consignments/CN-000009/waybill', {
    as: 'dispatch', body: { waybill: 'SR12345679', reason: 'Tidying up.' },
  });
  assert.equal(r.status, 409, JSON.stringify(r.body));
  assert.equal(r.body.code, 'WRONG_STATE');
});
