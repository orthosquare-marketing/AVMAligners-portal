// The clean-up's decisions, on plain rows. What it does to a real database is
// checked in CI; what it decides to do is checked here.

import test from 'node:test';
import assert from 'node:assert/strict';

import { labelChange, planDeletes, planLabels } from '../../../scripts/test-data-plan.mjs';

const rows = () => ({
  users: [
    { _id: 'u1', name: 'Accounts (demo)', email: 'demo.accounts@avmaligners.test', created_by: 'demo' },
    { _id: 'u2', name: 'A Real Person', email: 'person@example.com', created_by: 'demo' },
  ],
  partners: [{ _id: 'p1', ref: 'CP-1', name: 'Coastal', created_by: 'demo' }],
  dentists: [{ _id: 'd1', ref: 'DN-1', name: 'Dr. A', partner_id: 'p1', created_by: 'demo' }],
  patients: [
    { _id: 't1', ref: 'PT-1', patient_name: 'Sample Patient A', dentist_id: 'd1', partner_id: 'p1', created_by: 'demo' },
    { _id: 't2', ref: 'PT-2', patient_name: 'Somebody Else', dentist_id: 'd1', partner_id: 'p1', created_by: 'u9' },
  ],
  cases: [
    { _id: 'c1', ref: 'AVM-1', patient_id: 't1', dentist_id: 'd1', partner_id: 'p1' },
    { _id: 'c2', ref: 'AVM-2', patient_id: 't2', dentist_id: 'd1', partner_id: 'p1' },
  ],
  plans: [{ _id: 'pl1', case_id: 'c1' }],
  sets: [{ _id: 's1', ref: 'AVM-1-U01', case_id: 'c1' }, { _id: 's2', ref: 'AVM-2-U01', case_id: 'c2' }],
  batches: [{ _id: 'b1', ref: 'BT-1', set_ids: ['s1'] }],
  territories: [{ _id: 'x1', name: 'West', created_by: 'demo' }],
  price_lists: [{ _id: 'l1', name: 'Distributor', created_by: 'demo' }],
});
const gone = (plan) => plan.going.map((g) => String(g.row._id)).sort();

test('sample rows are labelled, and a second pass finds nothing to do', () => {
  assert.deepEqual(labelChange('partners', { name: 'Coastal' }), { name: 'Test Coastal' });
  assert.deepEqual(labelChange('partners', { name: 'Test Coastal' }), {});
  // "Latest" and "Contest" hold the letters and do not say it.
  assert.deepEqual(labelChange('partners', { name: 'Latest Dental' }), { name: 'Test Latest Dental' });
});

test('labelling leaves territories, price lists, real logins and unnamed records alone', () => {
  const { changes } = planLabels(rows());
  const touched = changes.map((c) => c.row._id);
  assert.deepEqual(touched.sort(), ['d1', 'p1', 't1', 'u1']);
});

test('a record typed in by hand is labelled only when it is named', () => {
  const { changes, unknown } = planLabels(rows(), ['PT-2', 'PT-99']);
  assert.ok(changes.some((c) => c.row._id === 't2'));
  assert.deepEqual(unknown, ['PT-99']);
});

test('a case takes its own plan, trays and emptied batch, and nothing of the next case', () => {
  const plan = planDeletes(rows(), ['AVM-1', 'PT-1']);
  assert.deepEqual(plan.blocked, []);
  assert.deepEqual(gone(plan), ['b1', 'c1', 'pl1', 's1', 't1']);
});

test('a patient is not deleted from under a case that stays', () => {
  const plan = planDeletes(rows(), ['PT-1']);
  assert.equal(plan.blocked.length, 1);
  assert.match(plan.blocked[0], /AVM-1 \(cases\) still points at PT-1/);
});

test('a batch holding another case\'s tray blocks the delete', () => {
  const mixed = rows();
  mixed.batches[0].set_ids = ['s1', 's2'];
  assert.match(planDeletes(mixed, ['AVM-1', 'PT-1']).blocked[0], /^BT-1/);
});

test('logins, territories and price lists cannot be named', () => {
  assert.equal(planDeletes(rows(), ['users/u1', 'territories/x1', 'price_lists/l1']).unknown.length, 3);
});
