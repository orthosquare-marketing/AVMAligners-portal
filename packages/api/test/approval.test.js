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
      // Ready for the orthodontist.
      { _id: 'pl-1', case_id: 'c-869', partner_id: 'p-coastal', version: 1,
        state: 'waiting_approval', planner_id: 'u-10',
        setup_file: 'setup-1', upper_count: 18, lower_count: 16,
        ipr_chart: { '13-12': 0.2 }, attachments: [], staging: null,
        created_at: new Date('2026-11-24'), created_by: 'u-10' },
      // A draft with nothing in it.
      { _id: 'pl-2', case_id: 'c-884', partner_id: 'p-coastal', version: 1,
        state: 'draft', planner_id: 'u-10',
        setup_file: null, upper_count: null, lower_count: null,
        created_at: new Date('2026-11-25'), created_by: 'u-10' },
      // A second plan on the same case, with the setup but no counts.
      { _id: 'pl-5', case_id: 'c-884', partner_id: 'p-coastal', version: 2,
        state: 'draft', planner_id: 'u-10',
        setup_file: 'setup-5', upper_count: null, lower_count: null,
        created_at: new Date('2026-11-26'), created_by: 'u-10' },
    ],
    approvals: [],
  },
});

const APPROVE = {
  password_reentered: true,
  approver_registration: 'MH-DC-44120',
  note: 'setup checked against the prescription',
};

// --- what an approval needs -----------------------------------------------

test('an approval needs the password re-entered at that moment', async () => {
  const { app } = seed();
  const { status, body } = await call(app, 'POST', '/api/plans/pl-1/approve', {
    as: 'orthodontist',
    body: { ...APPROVE, password_reentered: false },
  });
  assert.equal(status, 409);
  assert.match(body.error, /password re-entered/);
});

test('only the orthodontist approves — not the planner, not Admin', async () => {
  const { app } = seed();
  for (const who of ['planner', 'admin', 'management', 'salesHead']) {
    const r = await call(app, 'POST', '/api/plans/pl-1/approve', { as: who, body: APPROVE });
    assert.ok(r.status === 403 || r.status === 404, `${who} got ${r.status}`);
  }
  const ok = await call(app, 'POST', '/api/plans/pl-1/approve', { as: 'orthodontist', body: APPROVE });
  assert.equal(ok.status, 200);
});

test('a plan with no setup or no counts cannot reach approval', async () => {
  const { app } = seed();
  const noSetup = await call(app, 'POST', '/api/plans/pl-2/state', {
    as: 'planner', body: { to: 'waiting_approval' },
  });
  assert.equal(noSetup.status, 409);
  assert.match(noSetup.body.error, /without a setup/);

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
    as: 'orthodontist', body: APPROVE,
  });
  assert.equal(status, 200);
  assert.equal(body.state, 'approved');

  const sealed = store._data.approvals.at(-1);
  assert.equal(sealed.plan_id, 'pl-1');
  assert.equal(sealed.plan_version, 1);
  assert.equal(sealed.approver_name, 'Dr. A');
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
  await call(app, 'POST', '/api/plans/pl-1/approve', { as: 'orthodontist', body: APPROVE });
  assert.equal(store._data.approvals.length, before + 1);
  assert.equal(store._data.plans.find((p) => p._id === 'pl-1').state, 'approved');
});

// --- the fingerprint ------------------------------------------------------

test('the fingerprint covers what was approved and not the rest', () => {
  const plan = {
    _id: 'pl-1', version: 1, case_id: 'c-869', setup_file: 's',
    upper_count: 18, lower_count: 16, ipr_chart: null, attachments: [], staging: null,
  };
  const base = fingerprint(approvalPayload(plan));

  // A changed tray count is a different approval.
  assert.notEqual(base, fingerprint(approvalPayload({ ...plan, upper_count: 19 })));
  // A changed setup is a different approval.
  assert.notEqual(base, fingerprint(approvalPayload({ ...plan, setup_file: 's2' })));
  // A note or an updated_at is not.
  assert.equal(base, fingerprint(approvalPayload({ ...plan, note: 'typo fixed', updated_at: new Date() })));
});

test('the fingerprint does not depend on the order the fields arrived in', () => {
  const a = { _id: 'x', version: 1, case_id: 'c', setup_file: 's', upper_count: 1, lower_count: 2 };
  const b = { lower_count: 2, upper_count: 1, setup_file: 's', case_id: 'c', version: 1, _id: 'x' };
  assert.equal(fingerprint(approvalPayload(a)), fingerprint(approvalPayload(b)));
});

test('a plan changed after approval no longer matches its approval', async () => {
  const { app, store } = seed();
  await call(app, 'POST', '/api/plans/pl-1/approve', { as: 'orthodontist', body: APPROVE });

  // Somebody reaches into the database and changes the count. The portal
  // itself refuses this, but a database is a database.
  const row = store._data.plans.find((p) => p._id === 'pl-1');
  row.upper_count = 24;

  const { body } = await call(app, 'GET', '/api/plans/pl-1', { as: 'orthodontist' });
  assert.equal(body.state, 'approved');
  // The screen says so rather than leaving anybody to work it out.
  assert.equal(body.approval_matches, false, 'a changed plan still matched its approval');
});

// --- an approved plan is never edited -------------------------------------

test('an approved plan is not edited — it is superseded', async () => {
  const { app } = seed();
  await call(app, 'POST', '/api/plans/pl-1/approve', { as: 'orthodontist', body: APPROVE });

  const edit = await call(app, 'POST', '/api/plans/pl-1', {
    as: 'planner', body: { upper_count: 24 },
  });
  assert.equal(edit.status, 409);
  assert.match(edit.body.error, /never edited. Supersede it/);

  const sup = await call(app, 'POST', '/api/plans/pl-1/state', {
    as: 'orthodontist', body: { to: 'superseded', reason: 'refinement agreed on 30-11-2026' },
  });
  assert.equal(sup.status, 200);
  assert.equal(sup.body.state, 'superseded');
});

test('a plan with the orthodontist is not edited behind their back', async () => {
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
    as: 'orthodontist', body: { to: 'approved' },
  });
  assert.equal(r.status, 400);
  assert.match(r.body.error, /sealed/);
  assert.equal(store._data.approvals.length, 0);
  assert.equal(store._data.plans.find((p) => p._id === 'pl-1').state, 'waiting_approval');
});

test('an approval can be sent back to the planner with a reason', async () => {
  const { app } = seed();
  const r = await call(app, 'POST', '/api/plans/pl-1/state', {
    as: 'orthodontist',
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
    body: { case_id: 'c-884', setup_file: 'setup-9', upper_count: 12, lower_count: 10 },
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
  assert.equal(r.body.setup_file, MASK);
  assert.equal(r.body.ipr_chart ?? MASK, MASK);
  assert.ok(r.body.case_id, 'the case is visible, because that is what is billed');
});

test('an approval is in the register and the register refuses to change it', async () => {
  const { app, store } = seed();
  await call(app, 'POST', '/api/plans/pl-1/approve', { as: 'orthodontist', body: APPROVE });
  const sealed = store._data.approvals.at(-1);
  // There is no route anywhere that edits an approval.
  const r = await call(app, 'POST', `/api/approvals/${sealed._id}`, {
    as: 'orthodontist', body: { upper_count: 24 },
  });
  assert.equal(r.status, 404);
});
