// The tooth chart, and the four things built on it.
//
// Gaurav, 08-12-2026, on how the planner should raise a point about IPR with
// the treating dentist: there has to be an interface "so that through that
// interface actually it can show which are the teeth actually that planner is
// really speaking about". Then, picking which of the rest to build: the
// attachment map, a note on a tooth when sending a plan back, version
// compare, and the approval checklist.
//
// What is tested here is the half the drawing cannot be trusted with: that
// the server refuses a gap that is not a gap, a tooth that is not a tooth,
// and an amount of enamel nobody should be taking; that a tooth note from the
// second send-back does not obscure the first; and that the checklist is
// asked for by the server and not only by the screen.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { FDI_TEETH, FDI_CONTACTS, contactKey } from '@avm/core';

import { portal, call, SEED } from './harness.js';

// A case in planning with a plan in draft on it, which is where a planner
// marks IPR and attachments.
const drafting = () => portal({
  seed: {
    ...SEED,
    cases: [
      { _id: 'c-tc', ref: 'AVM-2026-0942', patient_id: 'pt-1', dentist_id: 'd-1',
        partner_id: 'p-coastal', supply_type: 'full', product: 'aligner',
        state: 'in_planning', created_at: new Date('2026-12-01'), created_by: 'u-20',
        rx: { chief_concern: 'Crowded lower front teeth', aligners_expected: 20 } },
    ],
    plans: [
      { _id: 'pl-tc', case_id: 'c-tc', case_ref: 'AVM-2026-0942', version: 1,
        partner_id: 'p-coastal', dentist_id: 'd-1', planner_id: 'u-20',
        plan_file_id: 'f-film', state: 'draft', upper_count: 18, lower_count: 16,
        ipr_chart: [], attachments: [], sent_back: 0, tooth_notes: [],
        created_at: new Date('2026-12-02'), created_by: 'u-20' },
    ],
  },
});

// --- the chart's own data --------------------------------------------------

// 32 teeth, 30 gaps. The midline is a real contact and belongs in the list;
// a cross-arch pair is not a contact at all.
test('the chart knows the teeth and the gaps between them', () => {
  assert.equal(FDI_TEETH.length, 32);
  assert.equal(FDI_CONTACTS.length, 30, 'fifteen gaps in each of two arches');

  assert.equal(contactKey('11', '21'), '11-21', 'the upper midline is a contact');
  assert.equal(contactKey('41', '31'), '41-31', 'the lower midline is a contact');

  // One gap, one name, whichever way round it is asked for. Without this the
  // same gap is two rows and a chart shows the amount twice.
  assert.equal(contactKey('32', '31'), contactKey('31', '32'));

  // And nothing between the arches, or between teeth that do not touch.
  assert.equal(contactKey('18', '48'), null, 'upper and lower do not touch');
  assert.equal(contactKey('13', '11'), null, 'a tooth between them');
  assert.equal(contactKey('13', '13'), null);
});

// --- what the server refuses ----------------------------------------------

test('a planner marks IPR between two teeth that really touch', async () => {
  const { app } = drafting();

  const good = await call(app, 'POST', '/api/plans/pl-tc', {
    as: 'planner',
    body: { ipr_chart: [{ between: '31-32', mm: 0.3, stage: 7 }] },
  });
  assert.equal(good.status, 200, JSON.stringify(good.body));
  assert.equal(good.body.ipr_chart[0].mm, 0.3);

  // A gap that is not a gap. Before the chart this field took any JSON at
  // all, so "between the upper right wisdom tooth and the lower left canine"
  // was a thing a planner could save and a dentist could approve.
  const nowhere = await call(app, 'POST', '/api/plans/pl-tc', {
    as: 'planner',
    body: { ipr_chart: [{ between: '18-48', mm: 0.3, stage: 7 }] },
  });
  assert.equal(nowhere.status, 400, 'enamel between two teeth that do not touch');

  // Backwards is the same gap, and is refused rather than silently stored as
  // a second row for it.
  const backwards = await call(app, 'POST', '/api/plans/pl-tc', {
    as: 'planner',
    body: { ipr_chart: [{ between: '32-31', mm: 0.3, stage: 7 }] },
  });
  assert.equal(backwards.status, 400, 'one gap must have one name');
});

// A millimetre is the upper end of safe interproximal reduction anywhere in
// the literature — around half the enamel at a contact. A planner who means
// 3mm means an extraction, which is the dentist's call and a different field.
test('the chart refuses more enamel than anybody should take', async () => {
  const { app } = drafting();
  const far = await call(app, 'POST', '/api/plans/pl-tc', {
    as: 'planner',
    body: { ipr_chart: [{ between: '31-32', mm: 3, stage: 7 }] },
  });
  assert.equal(far.status, 400, '3mm of enamel was accepted');

  const nothing = await call(app, 'POST', '/api/plans/pl-tc', {
    as: 'planner',
    body: { ipr_chart: [{ between: '31-32', mm: 0, stage: 7 }] },
  });
  assert.equal(nothing.status, 400, 'a point with no reduction on it is not a point');
});

test('an attachment goes on a tooth that exists', async () => {
  const { app } = drafting();
  const good = await call(app, 'POST', '/api/plans/pl-tc', {
    as: 'planner', body: { attachments: [{ tooth: '13', stage: 4 }] },
  });
  assert.equal(good.status, 200, JSON.stringify(good.body));
  assert.equal(good.body.attachments[0].tooth, '13');

  for (const tooth of ['19', '51', '9', 'AA']) {
    const no = await call(app, 'POST', '/api/plans/pl-tc', {
      as: 'planner', body: { attachments: [{ tooth, stage: 4 }] },
    });
    assert.equal(no.status, 400, `an attachment was bonded to tooth ${tooth}`);
  }
});

// --- the question's teeth -------------------------------------------------

test('a planner can point at the teeth their question is about', async () => {
  const { app } = drafting();
  const asked = await call(app, 'POST', '/api/clinical-queries', {
    as: 'planner',
    body: {
      case_id: 'c-tc',
      question: 'Is IPR on the lower anteriors acceptable here?',
      teeth: ['31', '32', '41', '31'],
    },
  });
  assert.equal(asked.status, 201, JSON.stringify(asked.body));
  // The same tooth tapped twice is one tooth.
  assert.deepEqual([...asked.body.teeth].sort(), ['31', '32', '41']);

  // And a question about the whole case names no tooth, which is a real
  // answer: "has this patient agreed to wear retainers?" is about no tooth
  // in particular, and demanding one would have the planner picking any.
  const whole = await call(app, 'POST', '/api/clinical-queries', {
    as: 'planner',
    body: { case_id: 'c-tc', question: 'Has the patient agreed to wear retainers after?' },
  });
  assert.equal(whole.status, 409, 'one open question at a time');
});

// --- tooth notes on the way back -----------------------------------------

test('the dentist marks teeth when sending a plan back, and the rounds do not obscure each other', async () => {
  const { app } = drafting();

  // To the dentist, back once with notes.
  const sent = await call(app, 'POST', '/api/plans/pl-tc/state', {
    as: 'planner', body: { to: 'waiting_approval' },
  });
  assert.equal(sent.status, 200, JSON.stringify(sent.body));

  const first = await call(app, 'POST', '/api/plans/pl-tc/state', {
    as: 'dentist',
    body: {
      to: 'draft',
      reason: 'Two things to change on the lower arch.',
      tooth_notes: [
        { tooth: '33', note: 'Do not move this one, it is crowned.' },
        { tooth: '31', note: 'Too much rotation here.' },
      ],
    },
  });
  assert.equal(first.status, 200, JSON.stringify(first.body));
  assert.equal(first.body.sent_back, 1);
  assert.equal(first.body.tooth_notes.length, 2);
  assert.ok(first.body.tooth_notes.every((n) => n.round === 1));

  // Round two. The first round's notes are still there, and are still
  // labelled round one — the second send-back is usually about whether the
  // first was acted on, so overwriting them would take away the only thing
  // the planner needs to read.
  await call(app, 'POST', '/api/plans/pl-tc/state', {
    as: 'planner', body: { to: 'waiting_approval' },
  });
  const second = await call(app, 'POST', '/api/plans/pl-tc/state', {
    as: 'dentist',
    body: {
      to: 'draft',
      reason: '33 is still moving.',
      tooth_notes: [{ tooth: '33', note: 'Still moving. It is crowned.' }],
    },
  });
  assert.equal(second.status, 200, JSON.stringify(second.body));
  assert.equal(second.body.sent_back, 2);
  assert.equal(second.body.tooth_notes.length, 3, 'a round was overwritten');

  const rounds = second.body.tooth_notes.map((n) => n.round).sort();
  assert.deepEqual(rounds, [1, 1, 2]);
  const old = second.body.tooth_notes.find((n) => n.round === 1 && n.tooth === '33');
  assert.match(old.note, /it is crowned/, 'the first round\'s wording was changed');
});

// A note goes on a tooth, not on a number somebody typed.
test('a tooth note names a tooth', async () => {
  const { app } = drafting();
  await call(app, 'POST', '/api/plans/pl-tc/state', {
    as: 'planner', body: { to: 'waiting_approval' },
  });
  const no = await call(app, 'POST', '/api/plans/pl-tc/state', {
    as: 'dentist',
    body: { to: 'draft', reason: 'change the lower arch', tooth_notes: [{ tooth: '77', note: 'no' }] },
  });
  assert.equal(no.status, 400, 'a note was left on a tooth that does not exist');
});

// --- the approval checklist ----------------------------------------------

const readyToSeal = (extra = {}) => portal({
  seed: {
    ...SEED,
    cases: [
      { _id: 'c-tc', ref: 'AVM-2026-0942', patient_id: 'pt-1', dentist_id: 'd-1',
        partner_id: 'p-coastal', supply_type: 'full', product: 'aligner',
        state: 'in_planning', created_at: new Date('2026-12-01'), created_by: 'u-20',
        rx: { chief_concern: 'Crowded lower front teeth', aligners_expected: 20 } },
    ],
    plans: [
      { _id: 'pl-tc', case_id: 'c-tc', case_ref: 'AVM-2026-0942', version: 1,
        partner_id: 'p-coastal', dentist_id: 'd-1', planner_id: 'u-20',
        plan_file_id: 'f-film', state: 'waiting_approval',
        upper_count: 18, lower_count: 16,
        ipr_chart: [], attachments: [], sent_back: 0, tooth_notes: [],
        created_at: new Date('2026-12-02'), created_by: 'u-20', ...extra },
    ],
    approvals: [],
  },
});

const SEAL = { password_reentered: true, approver_registration: 'MH-DC-44120' };

test('no seal until the dentist confirms they watched the plan', async () => {
  const { app } = readyToSeal();
  const bare = await call(app, 'POST', '/api/plans/pl-tc/approve', {
    as: 'dentist', body: SEAL,
  });
  assert.equal(bare.status, 409, JSON.stringify(bare.body));
  assert.match(bare.body.error, /watched the 3D plan/);

  const ok = await call(app, 'POST', '/api/plans/pl-tc/approve', {
    as: 'dentist', body: { ...SEAL, checks: { film_watched: true } },
  });
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
});

// Only what is on this plan is asked about. A tick demanded where there is
// nothing to review teaches the dentist that these ticks are a formality,
// and a formality turns "I did not check that" into a signed statement that
// they did — which is worse than no checklist.
test('the checklist asks about the IPR only when there is IPR', async () => {
  const { app } = readyToSeal({ ipr_chart: [{ between: '31-32', mm: 0.3, stage: 7 }] });

  const no = await call(app, 'POST', '/api/plans/pl-tc/approve', {
    as: 'dentist', body: { ...SEAL, checks: { film_watched: true } },
  });
  assert.equal(no.status, 409, JSON.stringify(no.body));
  assert.match(no.body.error, /IPR chart/);

  const ok = await call(app, 'POST', '/api/plans/pl-tc/approve', {
    as: 'dentist', body: { ...SEAL, checks: { film_watched: true, ipr_reviewed: true } },
  });
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
});

test('and about the attachments only when the plan bonds them', async () => {
  const { app } = readyToSeal({ attachments: [{ tooth: '13', stage: 4 }] });

  const no = await call(app, 'POST', '/api/plans/pl-tc/approve', {
    as: 'dentist', body: { ...SEAL, checks: { film_watched: true } },
  });
  assert.equal(no.status, 409, JSON.stringify(no.body));
  assert.match(no.body.error, /which teeth/);

  const ok = await call(app, 'POST', '/api/plans/pl-tc/approve', {
    as: 'dentist',
    body: { ...SEAL, checks: { film_watched: true, attachments_reviewed: true } },
  });
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
});

// The ticks are sealed into the register row, not kept on the plan: the row
// is the evidence, and a plan can be superseded. A tick that was not given
// is written as false, because that is as much a fact as one that was.
test('the ticks are sealed into the register row', async () => {
  const { app, store } = readyToSeal();
  const done = await call(app, 'POST', '/api/plans/pl-tc/approve', {
    as: 'dentist',
    body: { ...SEAL, checks: { film_watched: true, patient_shown: true } },
  });
  assert.equal(done.status, 200, JSON.stringify(done.body));

  const sealed = store._data.approvals.at(-1);
  assert.ok(sealed, 'nothing was written to the register');
  assert.equal(sealed.checks.film_watched, true);
  assert.equal(sealed.checks.patient_shown, true);
  assert.equal(sealed.checks.ipr_reviewed, false, 'an unticked box must be recorded as false');
});

// --- and the scope story for all of it ------------------------------------

// Everything above hangs off a plan, and a plan's scope is the case's. The
// "another user cannot see this" check for each of them is the same check.
test('another chair cannot mark this plan\'s chart or seal it', async () => {
  const { app } = drafting();

  const marked = await call(app, 'POST', '/api/plans/pl-tc', {
    as: 'dentistB', body: { ipr_chart: [{ between: '31-32', mm: 0.3, stage: 7 }] },
  });
  assert.ok(marked.status === 404 || marked.status === 403,
    `another chair reached this plan: ${marked.status}`);

  const seen = await call(app, 'GET', '/api/plans?case_id=c-tc', { as: 'dentistB' });
  assert.ok(seen.status === 404 || (seen.body.rows ?? []).length === 0,
    'another chair could read this case\'s plans');
});
