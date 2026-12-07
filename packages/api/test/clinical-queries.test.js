// A planner asking the treating dentist a clinical question, mid-plan.
//
// Gaurav, 08-12-2026, asking what the planner does with a doubt about IPR.
// Before this there were two answers and both were bad: guess, and find out
// at the approval, or build the whole plan and let it come back. One costs
// a sealed plan, the other costs a round of planning to ask one question.
//
// The case does not stop while they talk — these tests hold that, because it
// is the part most likely to be "improved" later into a paused state, and a
// paused case quietly stops the waiting-time figures meaning anything.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { portal, call, SEED } from './harness.js';

const seed = () => portal();

// A case the planner is working, so there is something to ask about.
const inPlanning = () => portal({
  seed: {
    ...SEED,
    cases: [
      { _id: 'c-cq', ref: 'AVM-2026-0941', patient_id: 'pt-1', dentist_id: 'd-1',
        partner_id: 'p-coastal', supply_type: 'full', product: 'aligner',
        state: 'in_planning', created_at: new Date('2026-12-01'), created_by: 'u-20' },
    ],
  },
});

test('a planner asks the dentist a question and the dentist answers it', async () => {
  const { app } = inPlanning();
  const asked = await call(app, 'POST', '/api/clinical-queries', {
    as: 'planner',
    body: { case_id: 'c-cq', question: 'Is IPR on the lower anteriors acceptable here?' },
  });
  assert.equal(asked.status, 201, JSON.stringify(asked.body));
  assert.equal(asked.body.state, 'open');
  assert.match(asked.body.ref, /^CQ-\d{4}-\d{4}$/);

  // The treating dentist sees it on their own case.
  const theirs = await call(app, 'GET', '/api/clinical-queries?case_id=c-cq', { as: 'dentist' });
  assert.equal(theirs.status, 200);
  assert.equal(theirs.body.rows.length, 1);
  assert.equal(theirs.body.rows[0].ref, asked.body.ref);

  const said = await call(app, 'POST', `/api/clinical-queries/${asked.body.ref}/state`, {
    as: 'dentist',
    body: { to: 'answered', answer: 'Up to 0.3mm per contact, nothing on the canines.' },
  });
  assert.equal(said.status, 200, JSON.stringify(said.body));
  assert.equal(said.body.state, 'answered');

  // And the answer is on the record, not only in the move. A year later,
  // when a remake is disputed, this is the evidence.
  const after = await call(app, 'GET', '/api/clinical-queries?case_id=c-cq', { as: 'planner' });
  assert.match(after.body.rows[0].answer, /0\.3mm/);
});

// The whole point of the thing: the planner keeps planning while they wait.
test('the case does not stop while the question is open', async () => {
  const { app } = inPlanning();
  await call(app, 'POST', '/api/clinical-queries', {
    as: 'planner',
    body: { case_id: 'c-cq', question: 'Is IPR on the lower anteriors acceptable here?' },
  });
  const theCase = await call(app, 'GET', '/api/cases/AVM-2026-0941', { as: 'planner' });
  assert.equal(theCase.status, 200);
  assert.equal(theCase.body.state, 'in_planning', 'an open question moved the case');
});

// A word on its own settles nothing, and the planner is going to plan from
// whatever comes back.
test('an answer has to be an answer', async () => {
  const { app } = inPlanning();
  const asked = await call(app, 'POST', '/api/clinical-queries', {
    as: 'planner',
    body: { case_id: 'c-cq', question: 'Can we extract the lower left five?' },
  });
  const bare = await call(app, 'POST', `/api/clinical-queries/${asked.body.ref}/state`, {
    as: 'dentist', body: { to: 'answered' },
  });
  assert.equal(bare.status, 409, 'an answer of nothing went through');

  const ok = await call(app, 'POST', `/api/clinical-queries/${asked.body.ref}/state`, {
    as: 'dentist', body: { to: 'answered', answer: 'Yes, extract it.' },
  });
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
});

// And a question has to be a question. "IPR?" asks the dentist to guess what
// about it, which is the phone call this replaces.
test('a question has to say what is being asked', async () => {
  const { app } = inPlanning();
  const no = await call(app, 'POST', '/api/clinical-queries', {
    as: 'planner', body: { case_id: 'c-cq', question: 'IPR?' },
  });
  assert.equal(no.status, 400, JSON.stringify(no.body));
});

// It is the treating dentist's clinical call. The partner holds the account,
// the roster and the money, and does not hold the chair — CLAUDE.md says the
// medicolegal approval is the treating dentist's, and this is the same rule
// one step earlier.
test('the partner may read the question and may not answer it', async () => {
  const { app } = inPlanning();
  const asked = await call(app, 'POST', '/api/clinical-queries', {
    as: 'planner',
    body: { case_id: 'c-cq', question: 'Is IPR on the lower anteriors acceptable here?' },
  });

  const read = await call(app, 'GET', '/api/clinical-queries?case_id=c-cq', { as: 'partnerA' });
  assert.equal(read.status, 200);
  assert.equal(read.body.rows.length, 1, 'the partner could not see the question on its own case');

  const tried = await call(app, 'POST', `/api/clinical-queries/${asked.body.ref}/state`, {
    as: 'partnerA', body: { to: 'answered', answer: 'Yes that is fine, go ahead.' },
  });
  assert.equal(tried.status, 403, 'a channel partner answered a clinical question');
});

// Planning withdraws, usually because the answer turned up in the records
// while they waited. The dentist does not withdraw the planner's question.
test('planning withdraws its own question and the dentist cannot', async () => {
  const { app } = inPlanning();
  const asked = await call(app, 'POST', '/api/clinical-queries', {
    as: 'planner', body: { case_id: 'c-cq', question: 'Has the lower left five been extracted?' },
  });

  const wrong = await call(app, 'POST', `/api/clinical-queries/${asked.body.ref}/state`, {
    as: 'dentist', body: { to: 'withdrawn', reason: 'Not my question to pull.' },
  });
  assert.equal(wrong.status, 403, 'the dentist withdrew the planner\'s question');

  const gone = await call(app, 'POST', `/api/clinical-queries/${asked.body.ref}/state`, {
    as: 'planner', body: { to: 'withdrawn', reason: 'The OPG shows it is already out.' },
  });
  assert.equal(gone.status, 200, JSON.stringify(gone.body));
});

// One at a time, on purpose. Two unanswered questions give the dentist a
// queue and the planner two half-answers to plan from.
test('one open question at a time', async () => {
  const { app } = inPlanning();
  const first = await call(app, 'POST', '/api/clinical-queries', {
    as: 'planner', body: { case_id: 'c-cq', question: 'Is IPR acceptable on the lower anteriors?' },
  });
  assert.equal(first.status, 201);

  const second = await call(app, 'POST', '/api/clinical-queries', {
    as: 'planner', body: { case_id: 'c-cq', question: 'And can we extract the lower left five?' },
  });
  assert.equal(second.status, 409, JSON.stringify(second.body));
  assert.equal(second.body.code, 'ALREADY_ASKED');
  assert.match(second.body.error, new RegExp(first.body.ref));

  // Answered, and the next question goes through.
  await call(app, 'POST', `/api/clinical-queries/${first.body.ref}/state`, {
    as: 'dentist', body: { to: 'answered', answer: 'Yes, up to 0.3mm per contact.' },
  });
  const third = await call(app, 'POST', '/api/clinical-queries', {
    as: 'planner', body: { case_id: 'c-cq', question: 'And can we extract the lower left five?' },
  });
  assert.equal(third.status, 201, JSON.stringify(third.body));
});

// Nothing to ask about on a case that is past planning. Asked as the lead,
// because a planner's own scope does not reach such a case at all — they get
// 404, which is right and is not this rule.
test('a question cannot be asked on a case past planning', async () => {
  const { app } = seed();
  const no = await call(app, 'POST', '/api/clinical-queries', {
    as: 'planningLead',
    body: { case_id: 'c-869', question: 'Should the retainer be a wire or a plate?' },
  });
  assert.equal(no.status, 409, JSON.stringify(no.body));
  assert.equal(no.body.code, 'WRONG_STATE');

  const theirs = await call(app, 'POST', '/api/clinical-queries', {
    as: 'planner',
    body: { case_id: 'c-869', question: 'Should the retainer be a wire or a plate?' },
  });
  assert.equal(theirs.status, 404, 'out of scope must be 404, never 403');
});

// The "another user cannot see this" check CLAUDE.md requires for each new
// record type. The question has no scope field of its own — it takes the
// case's — so this is really a test that the case is consulted first.
test('another chair cannot see or answer this question', async () => {
  const { app } = inPlanning();
  const asked = await call(app, 'POST', '/api/clinical-queries', {
    as: 'planner', body: { case_id: 'c-cq', question: 'Is IPR acceptable on the lower anteriors?' },
  });

  const theirs = await call(app, 'GET', '/api/clinical-queries?case_id=c-cq', { as: 'dentistB' });
  assert.ok(theirs.status === 404 || (theirs.body.rows ?? []).length === 0,
    'another chair could read this case\'s clinical questions');

  const answered = await call(app, 'POST', `/api/clinical-queries/${asked.body.ref}/state`, {
    as: 'dentistB', body: { to: 'answered', answer: 'Yes that is fine by me.' },
  });
  assert.equal(answered.status, 404, 'out of scope must be 404, never 403');
});
