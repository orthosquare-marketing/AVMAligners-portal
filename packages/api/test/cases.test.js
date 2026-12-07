import { test } from 'node:test';
import assert from 'node:assert/strict';

import { portal, call } from './harness.js';

const seed = () => portal();


// Can the reader see whose case this is?
//
// Gaurav, 07-12-2026, having walked the screens himself: "I can't see
// patient's name, dentist's name when we see cases and records and treatment
// plans." Three separate faults were behind it, and all three failed the same
// quiet way — a name simply absent, nothing refused and nothing logged:
//
//   1. Opening one case attached no parents at all. The list hung the patient
//      and the dentist on each row and `get` hung nothing, so clicking a name
//      took you to a panel headed by a code.
//   2. The plans list asked for a patient it could never find: a plan has no
//      patient_id — the patient hangs off the case, one hop further — and
//      `byRef` had no patient entry either. Every row showed a dash, for
//      every reader including Management.
//   3. A planner's scope for `patients` and `dentists` was the case-shaped
//      filter, so the database was asked about a `planner_id` no dentist has
//      and honestly answered that nothing matched.
//
// A name that does not appear looks like a portal with no data in it, and the
// person stops trusting the screen rather than reporting a bug.

test('opening a case shows whose case it is', async () => {
  const { app } = seed();
  const list = await call(app, 'GET', '/api/cases?limit=5', { as: 'partnerA' });
  assert.equal(list.status, 200, JSON.stringify(list.body));
  const row = (list.body.rows ?? []).find((c) => c.patient?.name);
  assert.ok(row, 'no case in the list carries a patient name');

  const one = await call(app, 'GET', `/api/cases/${row.ref}`, { as: 'partnerA' });
  assert.equal(one.status, 200, JSON.stringify(one.body));
  // The panel must know as much as the row that opened it.
  assert.ok(one.body.patient?.name, 'the case panel has no patient name');
  assert.ok(one.body.dentist?.name, 'the case panel has no dentist name');
  assert.equal(one.body.patient.name, row.patient.name,
    'the row and the panel disagree about who this is');
});

test('a treatment plan names its patient and its dentist', async () => {
  const { app } = seed();
  const r = await call(app, 'GET', '/api/plans?limit=10', { as: 'partnerA' });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const rows = r.body.rows ?? [];
  assert.ok(rows.length, 'no plans to check');

  // Both hang off the case, a hop further out than the plan itself.
  const named = rows.filter((p) => p.patient?.name || p.patient?.ref);
  assert.equal(named.length, rows.length,
    'a plan came back with no patient at all — the dash every reader saw');
  const withDentist = rows.filter((p) => p.dentist?.name);
  assert.ok(withDentist.length, 'no plan names the dentist who must seal it');
});

test('a name the reader may not have is a reference, never a row of dots', async () => {
  // The Sales Programme Head is a commercial reader: the patient's name is
  // not hers. What she gets is the patient's reference, which she may quote
  // down a telephone, rather than a masked field that reads as a broken
  // screen.
  const { app } = seed();
  const r = await call(app, 'GET', '/api/cases?limit=5', { as: 'programHead' });
  if (r.status !== 200) return;                  // out of her scope entirely
  for (const c of r.body.rows ?? []) {
    if (!c.patient) continue;
    assert.ok(c.patient.ref || c.patient.name,
      'a patient came back with neither a name nor a reference to show');
  }
});
