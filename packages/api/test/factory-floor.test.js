// M30 · The factory floor.
//
// Manthan's board. The thing worth testing is not that it answers 200 — a
// board that draws itself with every row missing answers 200 too, and that
// was the fault behind the partner price screen that passed for months. So
// each test here asks for something that can only be there if the join
// actually happened: a case in the factory, a department's stage counted from
// its own rows, and a clock that says late.

import test from 'node:test';
import assert from 'node:assert/strict';

import { SETTINGS } from '@avm/core';
import { portal, call } from './harness.js';

const DAY = 24 * 60 * 60 * 1000;
const ago = (days) => new Date(Date.now() - days * DAY);

/** Two cases in the factory: one inside the promise, one well past it. */
function withFactoryWork() {
  const { app, store } = portal();

  store._data.cases.push({
    _id: 'c-910', ref: 'AVM-2026-0910', partner_id: 'p-coastal', state: 'released',
    patient_id: 'pt-1', dentist_id: 'd-1', supply_type: 'full', product: 'aligner',
    needed_by: new Date('2026-12-20'),
    state_changed_at: ago(2), created_at: ago(9), created_by: 'u-07',
  });
  store._data.cases.push({
    _id: 'c-911', ref: 'AVM-2026-0911', partner_id: 'p-coastal', state: 'in_production',
    patient_id: 'pt-2', dentist_id: 'd-1', supply_type: 'full', product: 'aligner',
    needed_by: new Date('2026-12-12'),
    state_changed_at: ago(3), created_at: ago(20), created_by: 'u-07',
  });

  // The release moment is the audit trail's to say, so the late case's clock
  // only works if the board reads it there.
  store._data.audit_events ??= [];
  store._data.audit_events.push({
    _id: 'a-1', at: ago(11), action: 'case.state', entity: 'case',
    entity_ref: 'AVM-2026-0911', before: 'approved', after: 'released',
    actor_id: 'u-07', actor_role: 'partner',
  });

  // One department with rows, so a stage has something to be counted from.
  store._data.batches ??= [];
  store._data.batches.push({
    _id: 'b-1', ref: 'BT-0001', case_id: 'c-911', state: 'running',
    state_changed_at: ago(1), created_at: ago(2),
  });

  return { app, store };
}

test('the factory head sees the cases the factory is holding, and nothing else', async () => {
  const { app } = withFactoryWork();
  const r = await call(app, 'GET', '/api/factory-floor', { as: 'factoryHead' });
  assert.equal(r.status, 200, JSON.stringify(r.body));

  const refs = r.body.rows.map((x) => x.ref);
  assert.deepEqual(refs.sort(), ['AVM-2026-0910', 'AVM-2026-0911']);

  // A case still being planned, or already approved and not released, is not
  // the factory's yet. If the band ever widens, this is the test to argue
  // with first.
  assert.ok(!refs.includes('AVM-2026-0869'), 'an approved case is on the factory board');
  assert.ok(!refs.includes('AVM-2026-0877'), 'a case in planning is on the factory board');
});

test('the clock is read from the release, not from the last time anybody touched it', async () => {
  const { app } = withFactoryWork();
  const r = await call(app, 'GET', '/api/factory-floor', { as: 'factoryHead' });

  const late = r.body.rows.find((x) => x.ref === 'AVM-2026-0911');
  // Released eleven days ago by the audit trail, though its state last
  // changed three days ago. Reading `state_changed_at` would have called this
  // one three days old and said nothing was late.
  // Nine or ten, not eleven: the clock counts working days since 07-12-2026,
  // so the Sunday in the middle is not held against the floor. Still well
  // past the seven-day promise, which is what the flag is for.
  assert.ok(late.days_in_factory >= 8, `the clock says ${late.days_in_factory} days`);
  assert.ok(late.days_in_factory < 11, 'the clock is counting calendar days again');
  assert.equal(late.late, true, 'a case eleven days in the factory is not flagged');
  assert.ok(late.days_left < 0);

  const inTime = r.body.rows.find((x) => x.ref === 'AVM-2026-0910');
  assert.equal(inTime.late, false, 'a case two days in is flagged late');
  assert.equal(r.body.late, 1);
  assert.equal(r.body.factory_days, SETTINGS.factory_days);
});

test('a department says where it is from its own rows, and says nothing when it has none', async () => {
  const { app } = withFactoryWork();
  const r = await call(app, 'GET', '/api/factory-floor', { as: 'factoryHead' });

  const made = r.body.rows.find((x) => x.ref === 'AVM-2026-0911');
  assert.equal(made.departments.production.state, 'running');
  assert.equal(made.departments.production.count, 1);
  assert.equal(made.holder, 'production', 'the board cannot say who is holding it');

  // Nothing printed, checked, packed or shipped for it yet, and the board
  // says exactly that rather than guessing from the case's state.
  for (const quiet of ['printing', 'quality', 'packing', 'dispatch']) {
    assert.equal(made.departments[quiet].state, null, `${quiet} invented a stage`);
  }

  const fresh = r.body.rows.find((x) => x.ref === 'AVM-2026-0910');
  assert.equal(fresh.holder, null);
});

test('no database id reaches the board, in any row', async () => {
  const { app } = withFactoryWork();
  const r = await call(app, 'GET', '/api/factory-floor', { as: 'factoryHead' });
  for (const row of r.body.rows) {
    assert.equal(row._id, undefined, `${row.ref} carries its database id`);
  }
});

test('the seats it was taken off cannot reach it either', async () => {
  const { app } = withFactoryWork();
  // Hiding a module also refuses its routes — that is the whole point of
  // NOT_IN_MENU — so each of these answers 404 and not an empty board.
  for (const as of ['dispatch', 'logistics', 'quality', 'purchase', 'inventory', 'operator']) {
    const r = await call(app, 'GET', '/api/factory-floor', { as });
    assert.equal(r.status, 404, `${as} can still open the factory floor`);
  }
});

test('and the programme head can, because she coordinates with the factory', async () => {
  const { app } = withFactoryWork();
  const r = await call(app, 'GET', '/api/factory-floor', { as: 'programHead' });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.ok(r.body.rows.length > 0, 'her board is empty, which is worse than refused');
});

test('a case with no state_changed_at is still aged from the trail', async () => {
  // The fault this test exists for: the first version read
  // `state_changed_at` for a case sitting in `released` and only consulted
  // the audit trail for the rest. Anything seeded or imported has no such
  // field, so those cases came back ageless and never late — on a board
  // whose only job is finding late work.
  const { app, store } = portal();
  store._data.cases.push({
    _id: 'c-912', ref: 'AVM-2026-0912', partner_id: 'p-coastal', state: 'released',
    patient_id: 'pt-1', dentist_id: 'd-1', supply_type: 'full', product: 'aligner',
    created_at: ago(30), created_by: 'u-07',
  });
  store._data.audit_events ??= [];
  store._data.audit_events.push({
    _id: 'a-9', at: ago(20), action: 'case.state', entity: 'case',
    entity_ref: 'AVM-2026-0912', before: 'approved', after: 'released',
    actor_id: 'u-07', actor_role: 'partner',
  });

  const r = await call(app, 'GET', '/api/factory-floor', { as: 'factoryHead' });
  const row = r.body.rows.find((x) => x.ref === 'AVM-2026-0912');
  // Twenty calendar days is sixteen or seventeen working ones. What this
  // test is for is that it is aged *at all* — not ageless, which is how a
  // seeded case used to slip past a board whose only job is finding late work.
  assert.ok(row.days_in_factory >= 15, `the clock says ${row.days_in_factory}`);
  assert.equal(row.late, true);
});
