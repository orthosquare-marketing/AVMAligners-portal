// The case timeline, as the treating dentist reads it.
//
// Counted from rows that exist, never stored. The checks here are mostly
// about what does *not* get through: internal moves, a button pointing at a
// plan that is not there, a courier line with no waybill behind it.

import test from 'node:test';
import assert from 'node:assert/strict';

import { timelineOf, standingOf, TIMELINE_ACTIONS, LIFECYCLES } from '../src/index.js';

const day = (d) => new Date(`2026-11-${String(d).padStart(2, '0')}T09:00:00Z`);

const caseRow = {
  _id: 'c-1', ref: 'AVM-2026-0884', state: 'dispatched',
  created_at: day(1), created_by: 'u-dentist', created_by_name: 'Dr. A. Rao',
};

const moves = [
  { to: 'records_complete', at: day(3), by_name: 'Dr. A. Rao' },
  { to: 'in_planning', at: day(4), by_name: 'Planner One' },
  { to: 'approved', at: day(8), by_name: 'Dr. A. Rao' },
  { to: 'released', at: day(9), by_name: 'Coastal Dental Supplies' },
  { to: 'in_production', at: day(10), by_name: 'Factory Head' },
  { to: 'dispatched', at: day(14), by_name: 'Dispatch Desk' },
];

const plans = [
  { _id: 'pl-1', version: 1, state: 'superseded', plan_file_id: 'f-1' },
  { _id: 'pl-2', version: 2, state: 'approved', plan_file_id: 'f-2' },
];
const approvals = [{ _id: 'ap-1', plan_id: 'pl-2', at: day(8), approver_name: 'Dr. A. Rao' }];
const consignments = [{
  _id: 'cn-1', courier: 'Sample Courier', waybill: 'SMP-0001',
  picked_up_at: day(14), delivered_at: null,
}];

const full = () => timelineOf({
  caseRow, moves, plans, approvals, consignments,
  files: [{ _id: 'f-a', kind: 'record' }, { _id: 'f-b', kind: 'record' }, { _id: 'f-c', kind: 'scan' }],
});

// --- what it shows --------------------------------------------------------

test('the case starts with being raised', () => {
  const lines = full();
  const first = lines[lines.length - 1];
  assert.equal(first.key, 'case.raised');
  assert.equal(first.by_name, 'Dr. A. Rao');
});

test('it reads newest first', () => {
  const lines = full();
  for (let i = 1; i < lines.length; i += 1) {
    assert.ok(lines[i - 1].at >= lines[i].at, `${lines[i - 1].key} is older than ${lines[i].key}`);
  }
});

test('a move the dentist has no use for is left out', () => {
  // `in_planning` is our own business: a dentist waiting learns nothing from
  // being told the case reached a desk inside the factory.
  const lines = full();
  assert.ok(!lines.some((l) => l.key === 'case.inPlanning'));
  assert.ok(lines.some((l) => l.key === 'case.planApproved'));
});

test('every action is one the screen knows how to draw', () => {
  for (const line of full()) assert.ok(TIMELINE_ACTIONS.includes(line.action), line.action);
});

test('nothing undated gets through', () => {
  const lines = timelineOf({
    caseRow, plans, approvals, consignments, files: [{ _id: 'f-a', kind: 'record' }],
    moves: [...moves, { to: 'delivered', at: null, by_name: 'Nobody' }],
  });
  assert.ok(lines.every((l) => l.at instanceof Date));
});

// --- the action hangs off the line it belongs to --------------------------

test('the approval line opens the plan that was actually approved', () => {
  const line = full().find((l) => l.key === 'case.planApproved');
  assert.equal(line.action, 'plan');
  assert.equal(line.plan_id, 'pl-2');
  assert.equal(line.plan_version, 2);
  assert.equal(line.plan_file_id, 'f-2');
  assert.equal(line.approver_name, 'Dr. A. Rao');
});

test('the dispatch line tracks the consignment it went in', () => {
  const line = full().find((l) => l.key === 'case.dispatched');
  assert.equal(line.action, 'tracking');
  assert.equal(line.waybill, 'SMP-0001');
  assert.equal(line.courier, 'Sample Courier');
});

test('the records line counts the files that exist', () => {
  const line = full().find((l) => l.key === 'case.recordsComplete');
  assert.equal(line.action, 'records');
  assert.equal(line.count, 3);
});

test('the plan film is not counted as a patient record', () => {
  // It hangs off the plan and carries the case only for trace. Counting it
  // tells a dentist they uploaded one photograph more than they did.
  const lines = timelineOf({
    caseRow, moves, plans, approvals, consignments,
    files: [{ _id: 'f-a', kind: 'record' }, { _id: 'f-film', kind: 'setup' }],
  });
  assert.equal(lines.find((l) => l.key === 'case.recordsComplete').count, 1);
});

test('a case supplied in phases tracks the right consignment on each line', () => {
  const twice = timelineOf({
    caseRow: { ...caseRow, state: 'delivered' },
    files: [{ _id: 'f-a', kind: 'record' }],
    plans,
    approvals,
    moves: [...moves, { to: 'delivered', at: day(22), by_name: 'Logistics' }],
    consignments: [
      { _id: 'cn-1', courier: 'First Courier', waybill: 'SMP-0001', picked_up_at: day(14) },
      { _id: 'cn-2', courier: 'Second Courier', waybill: 'SMP-0002', picked_up_at: day(21) },
    ],
  });
  assert.equal(twice.find((l) => l.key === 'case.dispatched').waybill, 'SMP-0001');
  assert.equal(twice.find((l) => l.key === 'case.delivered').waybill, 'SMP-0002');
});

// --- a button is never drawn over nothing ---------------------------------

test('approved with no plan to open loses the button, not the line', () => {
  const lines = timelineOf({ caseRow, moves, files: [{ _id: 'f-a', kind: 'record' }], plans: [], approvals: [] });
  const line = lines.find((l) => l.key === 'case.planApproved');
  assert.ok(line, 'the approval still happened and is still shown');
  assert.equal(line.action, 'none');
  assert.equal(line.plan_id, undefined);
});

test('dispatched with no waybill loses the tracking button', () => {
  const lines = timelineOf({ caseRow, moves, plans, approvals, files: [{ _id: 'f-a', kind: 'record' }],
    consignments: [{ _id: 'cn-x', courier: 'Sample Courier', waybill: null }] });
  const line = lines.find((l) => l.key === 'case.dispatched');
  assert.equal(line.action, 'none');
  assert.equal(line.waybill, undefined);
});

test('records complete with no files on record loses the button', () => {
  const lines = timelineOf({ caseRow, moves, plans, approvals, files: [] });
  const line = lines.find((l) => l.key === 'case.recordsComplete');
  assert.equal(line.action, 'none');
  assert.equal(line.count, 0);
});

// --- nothing to show ------------------------------------------------------

test('a case with no case is an empty timeline, not a crash', () => {
  assert.deepEqual(timelineOf({}), []);
  assert.deepEqual(timelineOf(), []);
});

test('a case just raised shows exactly one line', () => {
  const lines = timelineOf({ caseRow: { ...caseRow, state: 'created' } });
  assert.equal(lines.length, 1);
  assert.equal(lines[0].key, 'case.raised');
});

// --- where it stands ------------------------------------------------------

test('the standing is a key and a position, not a state name', () => {
  const s = standingOf({ state: 'dispatched' });
  assert.equal(s.key, 'case.standing.dispatched');
  assert.equal(s.step, 7);
  assert.equal(s.of, 10);
  assert.equal(s.done, false);
});

test('a case just raised is one step along, not nought', () => {
  assert.equal(standingOf({ state: 'created' }).step, 1);
});

test('a closed case is done', () => {
  assert.equal(standingOf({ state: 'closed' }).done, true);
});

test('a cancelled case is not partway along anything', () => {
  const s = standingOf({ state: 'cancelled' });
  assert.equal(s.key, 'case.standing.cancelled');
  assert.equal(s.step, 0);
});

test('every state a case can reach has a standing', () => {
  // Without this, adding a state to the lifecycle shows a dentist a blank
  // where the sentence should be, and nothing would say so until somebody
  // opened that one case.
  for (const state of LIFECYCLES.case.states) {
    const s = standingOf({ state });
    assert.ok(s, state);
    assert.ok(s.key.startsWith('case.standing.'), `${state} → ${s.key}`);
    assert.ok(s.step >= 0 && s.step <= s.of, `${state} is at ${s.step} of ${s.of}`);
  }
});

test('a state the lifecycle does not have is not placed on the bar', () => {
  // A typo, or a state read from an old record. Better a line that says
  // nothing than a bar claiming a position that was never real.
  assert.equal(standingOf({ state: 'wishful' }).step, 0);
});
