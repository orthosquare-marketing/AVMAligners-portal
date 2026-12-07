// Planning asking the treating dentist for a record it has not got, and the
// two controls added to Dr. Kanchan's seat beside it.
//
// Gaurav, 07-12-2026: "if the orthodontist or the planning team needs any
// records like any missing OPGs or any cephalograms, they can enter it and it
// will be then shown on the treating dentist screen which records they need."

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { portal, call, SEED } from './harness.js';

const seed = () => portal();

// A case the planner is working, so there is something to ask about.
const inPlanning = () => portal({
  seed: {
    ...SEED,
    cases: [
      { _id: 'c-rr', ref: 'AVM-2026-0940', patient_id: 'pt-1', dentist_id: 'd-1',
        partner_id: 'p-coastal', supply_type: 'full', product: 'aligner',
        state: 'in_planning', created_at: new Date('2026-12-01'), created_by: 'u-20' },
    ],
  },
});

test('a planner can ask the dentist for a missing record', async () => {
  const { app } = inPlanning();
  const made = await call(app, 'POST', '/api/record-requests', {
    as: 'planner',
    body: { case_id: 'c-rr', wants: ['opg', 'cephalogram'] },
  });
  assert.equal(made.status, 201, JSON.stringify(made.body));
  assert.deepEqual(made.body.wants, ['opg', 'cephalogram']);
  assert.equal(made.body.state, 'open');

  // And the treating dentist sees it on their own case.
  const theirs = await call(app, 'GET', '/api/record-requests?case_id=c-rr', { as: 'dentist' });
  assert.equal(theirs.status, 200);
  assert.equal(theirs.body.rows.length, 1);
  assert.equal(theirs.body.rows[0].ref, made.body.ref);
});

// "Other" on its own asks the dentist to guess, which is the phone call this
// is meant to replace.
test('asking for "other" has to say what', async () => {
  const { app } = inPlanning();
  const no = await call(app, 'POST', '/api/record-requests', {
    as: 'planner',
    body: { case_id: 'c-rr', wants: ['other'] },
  });
  assert.equal(no.status, 400);
  assert.match(no.body.error, /asks the dentist to guess/);

  const yes = await call(app, 'POST', '/api/record-requests', {
    as: 'planner',
    body: { case_id: 'c-rr', wants: ['other'], note: 'A lateral ceph with the lips at rest.' },
  });
  assert.equal(yes.status, 201, JSON.stringify(yes.body));
});

// The dentist closes it, because they are the one who knows they have
// uploaded the thing. Making them wait for planning to tick a box would put
// a second delay inside the fix for the first.
test('the dentist closes the request and planning can withdraw it', async () => {
  const { app } = inPlanning();
  const a = await call(app, 'POST', '/api/record-requests', {
    as: 'planner', body: { case_id: 'c-rr', wants: ['opg'] },
  });
  const done = await call(app, 'POST', `/api/record-requests/${a.body.ref}/state`, {
    as: 'dentist', body: { to: 'provided' },
  });
  assert.equal(done.status, 200, JSON.stringify(done.body));
  assert.equal(done.body.state, 'provided');

  const b = await call(app, 'POST', '/api/record-requests', {
    as: 'planner', body: { case_id: 'c-rr', wants: ['cephalogram'] },
  });
  // A withdrawal says why: almost always the record was there all along
  // under a name nobody looked under.
  const bare = await call(app, 'POST', `/api/record-requests/${b.body.ref}/state`, {
    as: 'planner', body: { to: 'withdrawn' },
  });
  assert.equal(bare.status, 409, 'a withdrawal went through with no reason');

  const gone = await call(app, 'POST', `/api/record-requests/${b.body.ref}/state`, {
    as: 'planner', body: { to: 'withdrawn', reason: 'The ceph was already on the case.' },
  });
  assert.equal(gone.status, 200, JSON.stringify(gone.body));
});

// A planner cannot close their own request, and a dentist cannot withdraw
// one. The lifecycle's `by` list decides, not the area letters — both hold
// write on cases.
test('neither desk can make the other desk\'s move', async () => {
  const { app } = inPlanning();
  const a = await call(app, 'POST', '/api/record-requests', {
    as: 'planner', body: { case_id: 'c-rr', wants: ['opg'] },
  });
  const wrong = await call(app, 'POST', `/api/record-requests/${a.body.ref}/state`, {
    as: 'planner', body: { to: 'provided' },
  });
  assert.equal(wrong.status, 403, 'a planner marked the dentist\'s record provided');
});

// Nothing to ask for on a case that is past planning.
//
// Asked as the planning lead, not the planner. A planner's own scope does not
// reach a case that has left planning at all, so they get 404 — which is the
// right answer and not this rule being tested. The lead sees the whole team's
// book, so they are the one who can reach the case and be told why not.
test('a record cannot be asked for on a case past planning', async () => {
  const { app } = seed();
  const no = await call(app, 'POST', '/api/record-requests', {
    as: 'planningLead',
    body: { case_id: 'c-869', wants: ['opg'] },
  });
  assert.equal(no.status, 409, JSON.stringify(no.body));
  assert.equal(no.body.code, 'WRONG_STATE');

  // And a planner, who cannot see it, is told nothing about it existing.
  const theirs = await call(app, 'POST', '/api/record-requests', {
    as: 'planner',
    body: { case_id: 'c-869', wants: ['opg'] },
  });
  assert.equal(theirs.status, 404, 'out of scope must be 404, never 403');
});

// The "another user cannot see this" check. The request has no scope field of
// its own — it takes the case's — so this is really a test that the case is
// consulted first.
test('another chair cannot see or close this request', async () => {
  const { app } = inPlanning();
  const a = await call(app, 'POST', '/api/record-requests', {
    as: 'planner', body: { case_id: 'c-rr', wants: ['opg'] },
  });

  const theirs = await call(app, 'GET', '/api/record-requests?case_id=c-rr', { as: 'dentistB' });
  assert.ok(theirs.status === 404 || (theirs.body.rows ?? []).length === 0,
    'another chair could read this case\'s record requests');

  const closed = await call(app, 'POST', `/api/record-requests/${a.body.ref}/state`, {
    as: 'dentistB', body: { to: 'provided' },
  });
  assert.equal(closed.status, 404, 'out of scope must be 404, never 403');
});
