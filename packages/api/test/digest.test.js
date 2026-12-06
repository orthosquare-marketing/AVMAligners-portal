// The morning digest, which is the thing that makes a bell-only notice safe.
//
// A `news` notice goes to the bell alone. That is only defensible if nothing
// is lost by somebody not looking at the bell that day, and the digest is
// how nothing is lost. Which makes it a daily email that could, if it read
// the database its own way, start naming people's records at other people —
// so it is read through `scopedQuery` like everything else, and that is what
// these check.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { memoryStore } from '../src/store.js';
import { digestFor, digestsFor, chasesDue } from '../src/digest.js';
import { SEED } from './harness.js';

const NOW = new Date('2026-12-06T07:00:00Z');

const store = (extra = {}) => memoryStore({
  ...SEED,
  notices: [],
  ...extra,
});

const person = (over = {}) => ({
  _id: 'u-22', role: 'dentist', dentist_id: 'd-1', email: 'd@example.com', ...over,
});

test('a dentist is told what is waiting on them and nothing else', async () => {
  const db = store({
    plans: [
      { _id: 'p1', case_ref: 'AVM-2026-0869', state: 'waiting_approval', dentist_id: 'd-1', planner_id: 'u-10', state_changed_at: new Date('2026-11-28') },
      // Another dentist's plan. Must not appear, whatever else happens.
      { _id: 'p2', case_ref: 'AVM-2026-0999', state: 'waiting_approval', dentist_id: 'd-9', planner_id: 'u-10', state_changed_at: new Date('2026-11-28') },
    ],
  });

  const out = await digestFor(db, person(), { now: NOW });
  assert.ok(out, 'there is something to say');

  const approve = out.waiting.find((w) => w.key === 'turn.approvePlan');
  assert.ok(approve, 'the plan waiting with them');
  assert.equal(approve.count, 1, "the other dentist's plan is not theirs");
  assert.equal(approve.oldest, 8);
  assert.ok(!JSON.stringify(out).includes('AVM-2026-0999'), "another dentist's case must not appear");
});

test('nothing to say is said by saying nothing', async () => {
  // A daily email that arrives empty teaches people to filter it, and then
  // the one that matters is filtered too.
  const db = store({ cases: [], plans: [], dentists: [], partners: [], leads: [] });
  assert.equal(await digestFor(db, person({ _id: 'u-99', role: 'operator', dentist_id: null }), { now: NOW }), null);
});

test('a digest carries the notices from the day and not the week', async () => {
  const db = store({
    notices: [
      { _id: 'n1', to_user_id: 'u-22', say: 'notice.dispatched', vars: { ref: 'AVM-2026-0869', waybill: 'SR123' }, urgency: 'news', entity: 'case', at: new Date('2026-12-06T02:00:00Z') },
      { _id: 'n2', to_user_id: 'u-22', say: 'notice.delivered', vars: { ref: 'AVM-2026-0870' }, urgency: 'action', entity: 'case', at: new Date('2026-11-30T02:00:00Z') },
    ],
  });

  const out = await digestFor(db, person(), { now: NOW });
  const says = out.notices.map((n) => n.say);
  assert.deepEqual(says, ['notice.dispatched'], 'yesterday, not last week');
});

test('a digest cannot reach another person.s bell, even for Admin', async () => {
  const db = store({
    notices: [
      { _id: 'n1', to_user_id: 'u-22', say: 'notice.planWaiting', vars: { ref: 'AVM-2026-0869' }, urgency: 'action', entity: 'plan', at: NOW },
    ],
  });

  // Admin's scope is `all`, and `notices` is answered above the role switch
  // precisely so that full access to the portal is not access to an inbox.
  const admin = await digestFor(db, { _id: 'u-02', role: 'admin', email: 'a@example.com' }, { now: NOW });
  const theirs = admin?.notices ?? [];
  assert.ok(
    !theirs.some((n) => n.say === 'notice.planWaiting'),
    "Admin's digest must not carry the dentist's notice",
  );
});

test('a digest carries keys and variables, never a built sentence', async () => {
  // So the words are chosen in the reader's own language when the digest is
  // written, from the same ten-column table the screens read — and a change
  // of wording reaches every digest rather than only the new ones.
  const db = store({
    notices: [
      { _id: 'n1', to_user_id: 'u-22', say: 'notice.dispatched', vars: { ref: 'AVM-2026-0869', waybill: 'SR123' }, urgency: 'news', entity: 'case', at: NOW },
    ],
  });
  const out = await digestFor(db, person(), { now: NOW });
  assert.equal(out.notices[0].say, 'notice.dispatched');
  assert.deepEqual(out.notices[0].vars, { ref: 'AVM-2026-0869', waybill: 'SR123' });
});

test('no patient.s name travels in a digest', async () => {
  const db = store({
    notices: [
      {
        _id: 'n1', to_user_id: 'u-22', say: 'notice.delivered',
        // Even if something upstream had put one in the row, which the
        // notice allowlist already refuses.
        vars: { ref: 'AVM-2026-0869' },
        urgency: 'action', entity: 'case', at: NOW,
      },
    ],
    plans: [{ _id: 'p1', case_ref: 'AVM-2026-0869', state: 'waiting_approval', dentist_id: 'd-1', state_changed_at: new Date('2026-12-05') }],
  });

  const out = await digestFor(db, person(), { now: NOW });
  const asText = JSON.stringify(out);
  for (const name of ['Rao', 'Meera', 'Coastal']) {
    assert.ok(!asText.includes(name), `a digest carried the name ${name}`);
  }
});

test('everybody.s digests are built in one pass, and the quiet ones are left out', async () => {
  const db = store({
    plans: [{ _id: 'p1', case_ref: 'AVM-2026-0869', state: 'waiting_approval', dentist_id: 'd-1', planner_id: 'u-10', state_changed_at: new Date('2026-12-04') }],
  });

  const all = await digestsFor(db, [
    person(),
    { _id: 'u-10', role: 'planner', email: 'pl@example.com' },
    { _id: 'u-99', role: 'operator', email: 'op@example.com' },
  ], { now: NOW });

  const whom = all.map((d) => d.to);
  assert.ok(whom.includes('u-22'), 'the dentist holds the plan');
  assert.ok(!whom.includes('u-99'), 'nothing is waiting on the operator, so nothing is sent');
});

// --- chasing a turn nobody has picked up ----------------------------------

test('a stalled case is chased, and chased once', async () => {
  const old = new Date(NOW.getTime() - 12 * 864e5);   // 12 days, allowance 2
  const db = store({
    plans: [{ _id: 'p1', case_ref: 'AVM-2026-0869', state: 'waiting_approval', dentist_id: 'd-1', planner_id: 'u-10', state_changed_at: old }],
    cases: [], dentists: [], partners: [], leads: [], invoices: [], payments: [],
    print_orders: [], batches: [], boxes: [], nonconformances: [], brand_kits: [],
  });

  const due = await chasesDue(db, { now: NOW });
  const mine = due.filter((d) => d.entity === 'plan');
  assert.equal(mine.length, 1);
  assert.equal(mine[0].chase.stage, 'escalate', 'twelve days on a two-day allowance is stuck');
  assert.equal(mine[0].say, 'notice.stuck');
  assert.ok(mine[0].chase.to.includes('role:planning_lead'), 'somebody above hears about it');

  // Said once. A script run twice, or run again after a failure, must not
  // say the same thing twice — a chase that repeats every run teaches people
  // to ignore chases, which is the opposite of the point.
  await db.insert('notices', {
    to_user_id: 'u-22', say: 'notice.stuck', entity: 'plan', entity_id: 'p1',
    urgency: 'urgent', vars: {}, at: new Date(NOW.getTime() - 2 * 3600e3),
    created_at: NOW, created_by: 'portal',
  });

  const again = await chasesDue(db, { now: NOW });
  assert.equal(
    again.filter((d) => d.entity === 'plan').length, 0,
    'already chased within the quiet window',
  );
});

test('a chase that has gone quiet long enough is raised again', async () => {
  const old = new Date(NOW.getTime() - 12 * 864e5);
  const db = store({
    plans: [{ _id: 'p1', case_ref: 'AVM-2026-0869', state: 'waiting_approval', dentist_id: 'd-1', state_changed_at: old }],
    notices: [{
      _id: 'n1', to_user_id: 'u-22', say: 'notice.stuck', entity: 'plan', entity_id: 'p1',
      urgency: 'urgent', vars: {}, at: new Date(NOW.getTime() - 3 * 864e5),
    }],
  });
  const due = await chasesDue(db, { now: NOW });
  assert.equal(due.filter((d) => d.entity === 'plan').length, 1, 'three days later it is said again');
});

test('a turn still inside its time is not chased', async () => {
  const db = store({
    plans: [{ _id: 'p1', case_ref: 'AVM-2026-0869', state: 'waiting_approval', dentist_id: 'd-1', state_changed_at: new Date(NOW.getTime() - 864e5) }],
    cases: [], dentists: [], partners: [], leads: [], invoices: [], payments: [],
    print_orders: [], batches: [], boxes: [], nonconformances: [], brand_kits: [],
  });
  assert.deepEqual(await chasesDue(db, { now: NOW }), []);
});
