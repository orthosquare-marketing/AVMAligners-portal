// Which tray the patient is actually on.
//
// Asked for after the fit-and-remake SOP of 07-12-2026, where it is the fact
// the whole fault rule rests on. Align's warranty covers a mid-course
// correction unless there has been a change in treatment plan, patient
// compliance or dental anatomy — and compliance cannot be told apart from a
// plan that is wrong unless somebody knows where the patient actually is.
//
// So these tests are mostly about the promise behind it: that the number is
// said by the person who saw the patient, that it is dated, that it cannot
// exceed what the approved plan has, and that another partner can never
// reach it.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { portal, call, SEED } from './harness.js';

const seed = () => portal({
  seed: {
    ...SEED,
    cases: [
      ...SEED.cases.map((c) => (
        // The dentist's own case, carried far enough along that a patient
        // could be wearing something.
        c._id === 'c-884' ? { ...c, state: 'in_treatment' } : c
      )),
    ],
    plans: [
      { _id: 'pl-t', case_id: 'c-884', case_ref: 'AVM-2026-0884', partner_id: 'p-coastal',
        dentist_id: 'd-1', version: 1, state: 'approved', planner_id: 'u-10',
        plan_file_id: 'f-t', upper_count: 22, lower_count: 20,
        created_at: new Date('2026-12-01'), created_by: 'u-10' },
    ],
  },
});

test('the treating dentist says which tray, and it is dated and attributed', async () => {
  const { app, store } = seed();
  const r = await call(app, 'POST', '/api/cases/AVM-2026-0884/tray', {
    as: 'dentist', body: { upper_tray: 9, lower_tray: 8 },
  });
  assert.equal(r.status, 200, JSON.stringify(r.body));

  const row = store._data.cases.find((c) => c.ref === 'AVM-2026-0884');
  assert.equal(row.upper_tray, 9);
  assert.equal(row.lower_tray, 8);
  // A number with no date answers nothing: the question is always "where
  // should they have been by now".
  assert.ok(row.tray_said_at, 'a tray was recorded with no date');
  assert.ok(row.tray_said_by, 'a tray was recorded with nobody attached to it');
});

test('either arch alone, because the two do not advance together', async () => {
  // The commonest thing that happens when a tray does not seat is that one
  // arch is held back a step. A route that demanded both would be wrong
  // exactly when it was most needed.
  const { app, store } = seed();
  const r = await call(app, 'POST', '/api/cases/AVM-2026-0884/tray', {
    as: 'dentist', body: { upper_tray: 11 },
  });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const row = store._data.cases.find((c) => c.ref === 'AVM-2026-0884');
  assert.equal(row.upper_tray, 11);
  assert.equal(row.lower_tray ?? null, null, 'the other arch was invented');

  // But not neither.
  const empty = await call(app, 'POST', '/api/cases/AVM-2026-0884/tray', {
    as: 'dentist', body: {},
  });
  assert.equal(empty.status, 400, JSON.stringify(empty.body));
});

test('the patient cannot be on a tray the approved plan does not have', async () => {
  const { app } = seed();
  const r = await call(app, 'POST', '/api/cases/AVM-2026-0884/tray', {
    as: 'dentist', body: { upper_tray: 30 },
  });
  assert.equal(r.status, 409, JSON.stringify(r.body));
  // The refusal names the figure, so the dentist can see they typed the
  // lower arch's number into the upper box.
  assert.match(r.body.error, /22/);
});

test('nothing is recorded before the aligners have been released', async () => {
  // c-901 is still `created`. There is no tray in anybody's mouth.
  const { app } = seed();
  const r = await call(app, 'POST', '/api/cases/AVM-2026-0901/tray', {
    as: 'dentist', body: { upper_tray: 1 },
  });
  assert.equal(r.status, 409, JSON.stringify(r.body));
  assert.equal(r.body.code, 'WRONG_STATE');
});

test('another partner cannot see or set the tray on a case that is not theirs', async () => {
  const { app } = seed();
  for (const who of ['partnerB', 'distributor']) {
    const r = await call(app, 'POST', '/api/cases/AVM-2026-0884/tray', {
      as: who, body: { upper_tray: 3 },
    });
    // 404, never 403 — a 403 would confirm the case exists.
    assert.notEqual(r.status, 200, `${who} set the tray on another partner's case`);
    assert.notEqual(r.status, 403, `${who} got 403, which confirms the record exists`);
  }
});

test('the change is in the audit trail, with what it was before', async () => {
  const { app, store } = seed();
  await call(app, 'POST', '/api/cases/AVM-2026-0884/tray', {
    as: 'dentist', body: { upper_tray: 9 },
  });
  await call(app, 'POST', '/api/cases/AVM-2026-0884/tray', {
    as: 'dentist', body: { upper_tray: 12 },
  });
  const events = (store._data.audit_events ?? []).filter((e) => e.action === 'case.tray');
  assert.equal(events.length, 2, 'the tray changes are not both in the trail');
  // Going backwards is legitimate — a dentist steps a patient back when a
  // tray will not seat — so what matters is that the trail says it happened.
  assert.equal(events[1].before.upper_tray, 9);
  assert.equal(events[1].after.upper_tray, 12);
});
