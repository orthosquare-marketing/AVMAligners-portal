import { test } from 'node:test';
import assert from 'node:assert/strict';

import { portal, call, SEED } from './harness.js';
import { MASK } from '@avm/core';
import { fingerprint } from '../src/app.js';
import { approvalPayload } from '../src/routes/plans.js';

const seed = () => portal({
  seed: {
    ...SEED,
    plans: [
      // Ready for the treating dentist, whose chair c-869 is on.
      { _id: 'pl-1', case_id: 'c-869', case_ref: 'AVM-2026-0869', partner_id: 'p-coastal', dentist_id: 'd-1', version: 1,
        state: 'waiting_approval', planner_id: 'u-10',
        plan_file_id: 'f-plan-1', upper_count: 18, lower_count: 16,
        ipr_chart: { '13-12': 0.2 }, attachments: [], staging: null,
        created_at: new Date('2026-11-24'), created_by: 'u-10' },
      // A draft with nothing in it.
      { _id: 'pl-2', case_id: 'c-884', case_ref: 'AVM-2026-0884', partner_id: 'p-coastal', dentist_id: 'd-1', version: 1,
        state: 'draft', planner_id: 'u-10',
        plan_file_id: null, upper_count: null, lower_count: null,
        created_at: new Date('2026-11-25'), created_by: 'u-10' },
      // A second plan on the same case, with the 3D plan uploaded but no counts.
      { _id: 'pl-5', case_id: 'c-884', case_ref: 'AVM-2026-0884', partner_id: 'p-coastal', dentist_id: 'd-1', version: 2,
        state: 'draft', planner_id: 'u-10',
        plan_file_id: 'f-plan-5', upper_count: null, lower_count: null,
        created_at: new Date('2026-11-26'), created_by: 'u-10' },
    ],
    approvals: [],
  },
});

const APPROVE = {
  password_reentered: true,
  approver_registration: 'MH-DC-44120',
  note: 'setup checked against the prescription',
  // The checklist, added 08-12-2026. `film_watched` is asked of every
  // approval; the other two are asked only of a plan that has IPR or
  // attachments on it, and `patient_shown` is recorded rather than demanded.
  checks: { film_watched: true, patient_shown: true },
};

// --- what an approval needs -----------------------------------------------

test('an approval needs the password re-entered at that moment', async () => {
  const { app } = seed();
  const { status, body } = await call(app, 'POST', '/api/plans/pl-1/approve', {
    as: 'dentist',
    body: { ...APPROVE, password_reentered: false },
  });
  assert.equal(status, 409);
  assert.match(body.error, /password re-entered/);
});

test('only the treating dentist approves — not the planner, not Admin, not our orthodontist', async () => {
  const { app } = seed();
  for (const who of ['planner', 'admin', 'management', 'salesHead']) {
    const r = await call(app, 'POST', '/api/plans/pl-1/approve', { as: who, body: APPROVE });
    assert.ok(r.status === 403 || r.status === 404, `${who} got ${r.status}`);
  }
  const ok = await call(app, 'POST', '/api/plans/pl-1/approve', { as: 'dentist', body: APPROVE });
  assert.equal(ok.status, 200);
});

test('a plan with no setup or no counts cannot reach approval', async () => {
  const { app } = seed();
  const noSetup = await call(app, 'POST', '/api/plans/pl-2/state', {
    as: 'planner', body: { to: 'waiting_approval' },
  });
  assert.equal(noSetup.status, 409);
  assert.match(noSetup.body.error, /until the 3D plan is uploaded/);

  const noCounts = await call(app, 'POST', '/api/plans/pl-5/state', {
    as: 'planner', body: { to: 'waiting_approval' },
  });
  assert.equal(noCounts.status, 409);
  assert.match(noCounts.body.error, /set counts for both arches/);
});

// --- what an approval records ---------------------------------------------

test('an approval is sealed into the register with everything it needs', async () => {
  const { app, store } = seed();
  const { status, body } = await call(app, 'POST', '/api/plans/pl-1/approve', {
    as: 'dentist', body: APPROVE,
  });
  assert.equal(status, 200);
  assert.equal(body.state, 'approved');

  const sealed = store._data.approvals.at(-1);
  assert.equal(sealed.plan_id, 'pl-1');
  assert.equal(sealed.plan_version, 1);
  assert.equal(sealed.approver_name, 'Dr. Meera S.');
  assert.equal(sealed.approver_registration, 'MH-DC-44120');
  assert.equal(sealed.password_reentered, true);
  assert.equal(sealed.upper_count, 18);
  assert.equal(sealed.lower_count, 16);
  assert.ok(sealed.payload_fingerprint);
  assert.equal(sealed.release, '0.1.0-test');

  // And the plan points at it, so neither can be read without the other.
  assert.equal(body.approval_id, String(sealed._id));
  assert.equal(body.approval_matches, true);
});

test('the plan is only approved once the register row exists', async () => {
  // Written in that order on purpose. If the register write fails there is
  // no approved plan, rather than an approved plan with no evidence.
  const { app, store } = seed();
  const before = store._data.approvals.length;
  await call(app, 'POST', '/api/plans/pl-1/approve', { as: 'dentist', body: APPROVE });
  assert.equal(store._data.approvals.length, before + 1);
  assert.equal(store._data.plans.find((p) => p._id === 'pl-1').state, 'approved');
});

// --- the fingerprint ------------------------------------------------------

test('the fingerprint covers what was approved and not the rest', () => {
  const plan = {
    _id: 'pl-1', version: 1, case_id: 'c-869', plan_file_id: 'f-plan-1',
    upper_count: 18, lower_count: 16, ipr_chart: null, attachments: [], staging: null,
  };
  const base = fingerprint(approvalPayload(plan));

  // A changed tray count is a different approval.
  assert.notEqual(base, fingerprint(approvalPayload({ ...plan, upper_count: 19 })));
  // A changed setup is a different approval.
  assert.notEqual(base, fingerprint(approvalPayload({ ...plan, plan_file_id: 'f-plan-2' })));
  // A note or an updated_at is not.
  assert.equal(base, fingerprint(approvalPayload({ ...plan, note: 'typo fixed', updated_at: new Date() })));
});

test('the fingerprint does not depend on the order the fields arrived in', () => {
  const a = { _id: 'x', version: 1, case_id: 'c', plan_file_id: 'f-plan-1', upper_count: 1, lower_count: 2 };
  const b = { lower_count: 2, upper_count: 1, plan_file_id: 'f-plan-1', case_id: 'c', version: 1, _id: 'x' };
  assert.equal(fingerprint(approvalPayload(a)), fingerprint(approvalPayload(b)));
});

test('a plan changed after approval no longer matches its approval', async () => {
  const { app, store } = seed();
  await call(app, 'POST', '/api/plans/pl-1/approve', { as: 'dentist', body: APPROVE });

  // Somebody reaches into the database and changes the count. The portal
  // itself refuses this, but a database is a database.
  const row = store._data.plans.find((p) => p._id === 'pl-1');
  row.upper_count = 24;

  const { body } = await call(app, 'GET', '/api/plans/pl-1', { as: 'dentist' });
  assert.equal(body.state, 'approved');
  // The screen says so rather than leaving anybody to work it out.
  assert.equal(body.approval_matches, false, 'a changed plan still matched its approval');
});

// --- an approved plan is never edited -------------------------------------

test('an approved plan is not edited — it is superseded', async () => {
  const { app } = seed();
  await call(app, 'POST', '/api/plans/pl-1/approve', { as: 'dentist', body: APPROVE });

  const edit = await call(app, 'POST', '/api/plans/pl-1', {
    as: 'planner', body: { upper_count: 24 },
  });
  assert.equal(edit.status, 409);
  assert.match(edit.body.error, /never edited. Supersede it/);

  const sup = await call(app, 'POST', '/api/plans/pl-1/state', {
    as: 'dentist', body: { to: 'superseded', reason: 'refinement agreed on 30-11-2026' },
  });
  assert.equal(sup.status, 200);
  assert.equal(sup.body.state, 'superseded');
});

test('a plan with the treating dentist is not edited behind their back', async () => {
  const { app } = seed();
  const r = await call(app, 'POST', '/api/plans/pl-1', {
    as: 'planner', body: { upper_count: 20 },
  });
  assert.equal(r.status, 409);
  assert.match(r.body.error, /with the orthodontist/);
});

test('approval cannot be reached through the ordinary state route', async () => {
  // Otherwise an approved plan with no sealed row would be possible, which
  // is the exact fault everything here exists to prevent.
  const { app, store } = seed();
  const r = await call(app, 'POST', '/api/plans/pl-1/state', {
    as: 'dentist', body: { to: 'approved' },
  });
  assert.equal(r.status, 400);
  assert.match(r.body.error, /sealed/);
  assert.equal(store._data.approvals.length, 0);
  assert.equal(store._data.plans.find((p) => p._id === 'pl-1').state, 'waiting_approval');
});

test('an approval can be sent back to the planner with a reason', async () => {
  const { app } = seed();
  const r = await call(app, 'POST', '/api/plans/pl-1/state', {
    as: 'dentist',
    body: { to: 'draft', reason: 'IPR on 13-12 is more than the enamel allows' },
  });
  assert.equal(r.status, 200);
  assert.equal(r.body.state, 'draft');
  assert.match(r.body.state_reason, /IPR on 13-12/);
});

// --- a refinement is a new plan -------------------------------------------

test('a refinement is a new version under the same case', async () => {
  const { app } = seed();
  const made = await call(app, 'POST', '/api/plans', {
    as: 'planner',
    body: { case_id: 'c-884', upper_count: 12, lower_count: 10 },
  });
  assert.equal(made.status, 201);
  assert.equal(made.body.version, 3);       // pl-2 and pl-5 are already there
  assert.equal(made.body.state, 'draft');
  assert.equal(made.body.planner_id, 'u-10');
});

// --- nothing is made without it -------------------------------------------

test('the whole chain: no approval, nothing made', async () => {
  const { app } = seed();
  // c-884 has plans but none approved.
  const r = await call(app, 'POST', '/api/cases/AVM-2026-0884/state', {
    as: 'prodHead', body: { to: 'in_production' },
  });
  assert.ok(r.status === 403 || r.status === 404 || r.status === 409);
});

// --- who sees what --------------------------------------------------------

test('a partner sees its plan but not the planner working copy', async () => {
  const { app } = seed();
  const r = await call(app, 'GET', '/api/plans', { as: 'partnerA' });
  assert.equal(r.status, 200);
  // Read-only in approval: it can look, it cannot approve.
  const ap = await call(app, 'POST', '/api/plans/pl-1/approve', { as: 'partnerA', body: APPROVE });
  assert.ok(ap.status === 403 || ap.status === 404);
});

test('the setup and the IPR chart are masked from Accounts', async () => {
  const { app } = seed();
  const r = await call(app, 'GET', '/api/plans/pl-1', { as: 'accounts' });
  // Accounts reaches the plan, because an invoice is raised against one and
  // the route asks for it by name. What they get is its existence, its case
  // and its state; the clinical content is masked.
  assert.equal(r.status, 200);
  assert.equal(r.body.plan_file_id, MASK);
  assert.equal(r.body.ipr_chart ?? MASK, MASK);
  assert.ok(r.body.case_id, 'the case is visible, because that is what is billed');
});

test('an approval is in the register and the register refuses to change it', async () => {
  const { app, store } = seed();
  await call(app, 'POST', '/api/plans/pl-1/approve', { as: 'dentist', body: APPROVE });
  const sealed = store._data.approvals.at(-1);
  // There is no route anywhere that edits an approval.
  const r = await call(app, 'POST', `/api/approvals/${sealed._id}`, {
    as: 'dentist', body: { upper_count: 24 },
  });
  assert.equal(r.status, 404);
});

// --- the treating dentist -------------------------------------------------
// From 03-12-2026 the seal is the treating dentist's. They are the first
// outside login that is not a channel partner, and their scope is their own
// chair rather than the partner's whole book.

test('a treating dentist sees their own chair and nobody else\'s', async () => {
  const { app } = seed();

  const mine = await call(app, 'GET', '/api/plans/pl-1', { as: 'dentist' });
  assert.equal(mine.status, 200);

  // d-9 is another dentist, working through a different partner entirely.
  const theirs = await call(app, 'GET', '/api/plans/pl-1', { as: 'dentistB' });
  assert.equal(theirs.status, 404, 'a dentist reached another dentist\'s plan');
});

test('the planning team produces the plan and does not sign it', async () => {
  const { app } = seed();

  // The lead sees everything the team is working on — that is the job.
  const seen = await call(app, 'GET', '/api/plans/pl-1', { as: 'planningLead' });
  assert.equal(seen.status, 200);

  // And still cannot seal it. The seal belongs to the clinician who
  // examined the patient, whatever letters the planning team holds.
  for (const who of ['planningLead', 'planner']) {
    const sealed = await call(app, 'POST', '/api/plans/pl-1/approve', {
      as: who, body: APPROVE,
    });
    assert.equal(sealed.status, 403, `${who} sealed an approval`);
  }
});

test('a channel partner can watch a plan but cannot touch it', async () => {
  const { app } = seed();

  // The commercial relationship is theirs; the clinical decision is not.
  const seen = await call(app, 'GET', '/api/plans/pl-1', { as: 'partnerA' });
  assert.equal(seen.status, 200);

  const sealed = await call(app, 'POST', '/api/plans/pl-1/approve', {
    as: 'partnerA', body: APPROVE,
  });
  assert.equal(sealed.status, 403);

  const sentBack = await call(app, 'POST', '/api/plans/pl-1/state', {
    as: 'partnerA', body: { to: 'draft', reason: 'we would rather it were cheaper' },
  });
  assert.equal(sentBack.status, 403);
});

test('a plan carries the dentist of the case it is on', async () => {
  const { app } = seed();
  const made = await call(app, 'POST', '/api/plans', {
    as: 'planner',
    body: { case_id: 'c-884', upper_count: 12, lower_count: 12 },
  });
  assert.equal(made.status, 201);
  // Without this the person who has to seal it cannot see what they are
  // being asked to sign.
  assert.equal(made.body.dentist_id, 'd-1');
});

test('no screen is ever handed a database id for the case', async () => {
  const { app } = seed();
  // A case is its reference to every person who sees it. The approval queue
  // printed case_id for months, which is an id out of the database in front
  // of a clinician — and unreadable down a telephone.
  const { body } = await call(app, 'GET', '/api/plans?state=waiting_approval', { as: 'dentist' });
  for (const p of body.rows) {
    assert.match(p.case_ref ?? '', /^AVM-\d{4}-\d{4}$/, 'a plan row carried no case reference');
  }
});

test('the sealed approval names the case by its reference', async () => {
  const { app, store } = seed();
  await call(app, 'POST', '/api/plans/pl-1/approve', { as: 'dentist', body: APPROVE });
  const row = store._data.approvals.at(-1);
  assert.match(row.case_ref, /^AVM-\d{4}-\d{4}$/);
  assert.ok(!row.case_ref.startsWith('c-'), 'the register recorded a database id');
});

// --- the dentist approves what they can watch -----------------------------
//
// Added 06-12-2026. The plan was a text field holding a file name somebody
// typed, and a dentist was asked to seal a medicolegal approval on it. They
// approve the film they watched and showed the patient.

test('a plan cannot go for approval until the 3D plan is uploaded', async () => {
  const { app } = seed();
  const r = await call(app, 'POST', '/api/plans/pl-2/state', {
    as: 'planner', body: { to: 'waiting_approval' },
  });
  assert.equal(r.status, 409);
  assert.match(r.body.error, /approves what they can watch/);
});

test('the named plan file has to be a 3D plan uploaded against this plan', async () => {
  const { app, store } = seed();
  store._data.files.push(
    // Right kind, another plan.
    { _id: 'f-other', kind: 'setup', plan_id: 'pl-9', filename: 'other.mp4',
      content_type: 'video/mp4', size_bytes: 900, sha256: 'a'.repeat(64),
      state: 'uploaded', created_at: new Date(), created_by: 'u-10' },
    // This plan, wrong kind.
    { _id: 'f-record', kind: 'record', plan_id: 'pl-2', filename: 'photo.jpg',
      content_type: 'image/jpeg', size_bytes: 900, sha256: 'b'.repeat(64),
      state: 'uploaded', created_at: new Date(), created_by: 'u-10' },
  );

  for (const id of ['f-other', 'f-record', 'f-nothing']) {
    const r = await call(app, 'POST', '/api/plans/pl-2/plan-file', {
      as: 'planner', body: { file_id: id },
    });
    assert.equal(r.status, 400, `${id} was accepted as this plan's film`);
  }
});

test('naming the plan file lets it go for approval, and the seal covers that film', async () => {
  const { app, store } = seed();
  store._data.files.push(
    { _id: 'f-film', kind: 'setup', plan_id: 'pl-2', filename: 'plan.mp4',
      content_type: 'video/mp4', size_bytes: 90000, sha256: 'c'.repeat(64),
      state: 'uploaded', created_at: new Date(), created_by: 'u-10' },
  );

  const named = await call(app, 'POST', '/api/plans/pl-2/plan-file', {
    as: 'planner', body: { file_id: 'f-film' },
  });
  assert.equal(named.status, 200);

  await call(app, 'POST', '/api/plans/pl-2', {
    as: 'planner', body: { upper_count: 14, lower_count: 12 },
  });
  const sent = await call(app, 'POST', '/api/plans/pl-2/state', {
    as: 'planner', body: { to: 'waiting_approval' },
  });
  assert.equal(sent.status, 200, JSON.stringify(sent.body));

  // Swapping the film after the seal has to break the fingerprint — an
  // approval that survived a different plan would cover a plan nobody
  // approved.
  const before = fingerprint(approvalPayload(store._data.plans.find((x) => x._id === 'pl-2')));
  const after = fingerprint(approvalPayload({
    ...store._data.plans.find((x) => x._id === 'pl-2'), plan_file_id: 'f-another',
  }));
  assert.notEqual(before, after);
});

test('an approved plan is not re-filmed', async () => {
  const { app, store } = seed();
  store._data.files.push(
    { _id: 'f-film2', kind: 'setup', plan_id: 'pl-1', filename: 'plan.mp4',
      content_type: 'video/mp4', size_bytes: 90000, sha256: 'd'.repeat(64),
      state: 'uploaded', created_at: new Date(), created_by: 'u-10' },
  );
  const plan = store._data.plans.find((x) => x._id === 'pl-1');
  if (plan) plan.state = 'approved';

  const r = await call(app, 'POST', '/api/plans/pl-1/plan-file', {
    as: 'planner', body: { file_id: 'f-film2' },
  });
  assert.equal(r.status, 409);
  assert.match(r.body.error, /Supersede it and plan again/);
});

// The reason a plan came back.
//
// The pair walk on 07-12-2026: the dentist sent a plan back saying the lower
// midline was wrong, and from the planner's seat the plan had simply become a
// draft again with nothing saying why. The lifecycle had stored it on the
// record the whole time — this holds that it keeps doing so, because the
// screen now prints it and a screen printing an empty field is the same
// silence wearing a different coat.
test('a plan sent back carries what the dentist asked to be changed', async () => {
  const { app } = seed();
  const why = 'The lower midline is not where I asked. Please revise.';

  // A reason is not optional on this move: a plan that comes back saying
  // nothing is the fault this test exists for, so it is asked first.
  const silent = await call(app, 'POST', '/api/plans/pl-1/state', {
    as: 'dentist', body: { to: 'draft' },
  });
  assert.equal(silent.status, 409, JSON.stringify(silent.body));

  const back = await call(app, 'POST', '/api/plans/pl-1/state', {
    as: 'dentist', body: { to: 'draft', reason: why },
  });
  assert.equal(back.status, 200, JSON.stringify(back.body));
  assert.equal(back.body.state, 'draft');
  assert.equal(back.body.state_reason, why,
    'the plan came back with no record of what to change');

  // And the planner reads it off the plan itself, in their own seat.
  const theirs = await call(app, 'GET', '/api/plans/pl-1', { as: 'planner' });
  assert.equal(theirs.status, 200);
  assert.equal(theirs.body.state_reason, why,
    'the planner cannot read, on the plan itself, why it came back');
});

// --- the optional planning-lead review ------------------------------------
//
// Gaurav, 07-12-2026, asked for a lead approval step before a plan goes to
// the treating dentist, and then for it to be optional: a planner may send
// a plan straight to the dentist, or hand it to the lead first.

const readySeed = () => portal({
  seed: {
    ...SEED,
    plans: [
      { _id: 'pl-9', case_id: 'c-884', case_ref: 'AVM-2026-0884', partner_id: 'p-coastal',
        dentist_id: 'd-1', version: 1, state: 'draft', planner_id: 'u-10',
        plan_file_id: 'f-plan-9', upper_count: 20, lower_count: 18,
        created_at: new Date('2026-12-01'), created_by: 'u-10' },
    ],
    approvals: [],
  },
});

test('a planner may send a plan to the dentist directly, or hand it to the lead first', async () => {
  for (const road of ['waiting_approval', 'with_lead']) {
    const { app } = readySeed();
    const r = await call(app, 'POST', '/api/plans/pl-9/state', {
      as: 'planner', body: { to: road },
    });
    assert.equal(r.status, 200, `${road}: ${JSON.stringify(r.body)}`);
    assert.equal(r.body.state, road);
  }
});

test('the lead passes a plan on to the dentist, or sends it back with a reason', async () => {
  const { app, store } = readySeed();
  await call(app, 'POST', '/api/plans/pl-9/state', { as: 'planner', body: { to: 'with_lead' } });

  // Back to the planner needs a reason — a plan that comes back saying
  // nothing is the whole fault this guard exists for.
  const silent = await call(app, 'POST', '/api/plans/pl-9/state', {
    as: 'planningLead', body: { to: 'draft' },
  });
  assert.equal(silent.status, 409, JSON.stringify(silent.body));

  const why = 'The upper count does not match the staging. Please re-check.';
  const back = await call(app, 'POST', '/api/plans/pl-9/state', {
    as: 'planningLead', body: { to: 'draft', reason: why },
  });
  assert.equal(back.status, 200, JSON.stringify(back.body));
  assert.equal(back.body.state, 'draft');
  assert.equal(back.body.state_reason, why);

  // And on the second pass the lead sends it through.
  await call(app, 'POST', '/api/plans/pl-9/state', { as: 'planner', body: { to: 'with_lead' } });
  const on = await call(app, 'POST', '/api/plans/pl-9/state', {
    as: 'planningLead', body: { to: 'waiting_approval' },
  });
  assert.equal(on.status, 200, JSON.stringify(on.body));
  assert.equal(on.body.state, 'waiting_approval');
  assert.equal(store._data.plans.find((p) => p._id === 'pl-9').state, 'waiting_approval');
});

test('the planner is told when the lead passes their plan on, and not when they sent it themselves', async () => {
  // The planner pressed the button on the direct road; telling them about
  // their own press is noise. The lead's road is news.
  const direct = readySeed();
  await call(direct.app, 'POST', '/api/plans/pl-9/state', {
    as: 'planner', body: { to: 'waiting_approval' },
  });
  const minePressed = (direct.store._data.notices ?? [])
    .filter((n) => n.to_user_id === 'u-10');
  assert.equal(minePressed.length, 0,
    'the planner was told about a move they made themselves');

  const viaLead = readySeed();
  await call(viaLead.app, 'POST', '/api/plans/pl-9/state', {
    as: 'planner', body: { to: 'with_lead' },
  });
  await call(viaLead.app, 'POST', '/api/plans/pl-9/state', {
    as: 'planningLead', body: { to: 'waiting_approval' },
  });
  const told = (viaLead.store._data.notices ?? [])
    .filter((n) => n.to_user_id === 'u-10');
  assert.equal(told.length, 1,
    'the planner was not told that the lead had passed their plan on');
});

// --- several plans are options, and the dentist picks one -----------------

test('approving one plan sets the other plans on that case aside', async () => {
  // Gaurav, 07-12-2026: the planner sends several plans and the dentist
  // picks the best one. So the rest are not rejected and are not left
  // sitting in the dentist's queue either — they are set aside.
  const { app, store } = portal({
    seed: {
      ...SEED,
      plans: [
        { _id: 'pl-a', case_id: 'c-884', case_ref: 'AVM-2026-0884', partner_id: 'p-coastal',
          dentist_id: 'd-1', version: 1, state: 'waiting_approval', planner_id: 'u-10',
          plan_file_id: 'f-a', upper_count: 20, lower_count: 18,
          created_at: new Date('2026-12-01'), created_by: 'u-10' },
        { _id: 'pl-b', case_id: 'c-884', case_ref: 'AVM-2026-0884', partner_id: 'p-coastal',
          dentist_id: 'd-1', version: 2, state: 'waiting_approval', planner_id: 'u-10',
          plan_file_id: 'f-b', upper_count: 22, lower_count: 20,
          created_at: new Date('2026-12-02'), created_by: 'u-10' },
        { _id: 'pl-c', case_id: 'c-884', case_ref: 'AVM-2026-0884', partner_id: 'p-coastal',
          dentist_id: 'd-1', version: 3, state: 'draft', planner_id: 'u-10',
          plan_file_id: 'f-c', upper_count: null, lower_count: null,
          created_at: new Date('2026-12-03'), created_by: 'u-10' },
        // Another case entirely. Nothing here touches it.
        { _id: 'pl-z', case_id: 'c-869', case_ref: 'AVM-2026-0869', partner_id: 'p-coastal',
          dentist_id: 'd-1', version: 1, state: 'waiting_approval', planner_id: 'u-10',
          plan_file_id: 'f-z', upper_count: 18, lower_count: 16,
          created_at: new Date('2026-12-01'), created_by: 'u-10' },
      ],
      approvals: [],
    },
  });

  const r = await call(app, 'POST', '/api/plans/pl-b/approve', { as: 'dentist', body: APPROVE });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.state, 'approved');

  const by = (id) => store._data.plans.find((p) => p._id === id);
  assert.equal(by('pl-b').state, 'approved');
  assert.equal(by('pl-a').state, 'not_chosen', 'a sibling was left in the dentist queue');
  assert.equal(by('pl-c').state, 'not_chosen', 'a sibling draft was left live');
  assert.equal(by('pl-z').state, 'waiting_approval', 'another case lost its plan');

  // The reason says which one was chosen, so the planner reading the plan a
  // month later can see it was a choice and not a fault.
  assert.match(by('pl-a').state_reason ?? '', /chosen/i);
  assert.deepEqual([...r.body.set_aside].sort(), [1, 3]);
});

test('a planner still cannot supersede an approved plan', async () => {
  // The area check used to stop this; the lifecycle stops it now. Same
  // refusal, from the rule that actually names who may make the move.
  const { app } = seed();
  await call(app, 'POST', '/api/plans/pl-1/approve', { as: 'dentist', body: APPROVE });
  const r = await call(app, 'POST', '/api/plans/pl-1/state', {
    as: 'planner', body: { to: 'superseded', reason: 'I want another go' },
  });
  assert.ok(r.status === 403 || r.status === 409, `planner got ${r.status}`);
});
