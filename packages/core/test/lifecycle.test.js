import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  canMove, move, nextStates, statesOf, LIFECYCLES, CODES, GUARDS,
} from '../src/index.js';
import { USERS, CASES, PLANS, PARTNERS, LOTS, MACHINES, INVOICES, BOXES, TICKETS, NOW } from './fixtures.js';

// --- the table itself ------------------------------------------------------

test('every move in every lifecycle names states that exist', () => {
  for (const [entity, spec] of Object.entries(LIFECYCLES)) {
    assert.ok(spec.states.includes(spec.start), `${entity}: start state is not in states`);
    for (const m of spec.moves) {
      assert.ok(spec.states.includes(m.to), `${entity}: unknown target ${m.to}`);
      for (const f of m.from) {
        assert.ok(spec.states.includes(f), `${entity}: unknown source ${f}`);
      }
    }
  }
});

test('there is no delete anywhere — every ending is a state', () => {
  for (const [entity, spec] of Object.entries(LIFECYCLES)) {
    for (const m of spec.moves) {
      assert.notEqual(m.to, 'deleted_record', `${entity} has a delete`);
    }
  }
  // Not even the retention rule deletes a record. A file past 180 days goes
  // to 'expired': the bytes are removed, and what was uploaded, by whom and
  // when stays on the case history. Nothing in this portal is ever deleted,
  // which is why no lifecycle anywhere has a state that says it is.
  assert.ok(statesOf('scan_file').includes('expired'));
  for (const entity of Object.keys(LIFECYCLES)) {
    for (const state of statesOf(entity)) {
      assert.ok(!/^delet/.test(state), `${entity} can be deleted (${state})`);
    }
  }
});

// --- the four refusals, in the order a person reads them -------------------

test('a state the entity never has is refused', () => {
  const r = canMove('case', CASES.ok, 'shipped', USERS.admin);
  assert.equal(r.code, CODES.UNKNOWN_STATE);
  assert.match(r.reason, /never in a state called shipped/);
});

test('a real state reached by no move is refused', () => {
  const r = canMove('plan', PLANS.bareDraft, 'draft', USERS.planner);
  assert.equal(r.code, CODES.NO_SUCH_MOVE);
  assert.match(r.reason, /already draft/);
});

test('the right move from the wrong state names the states it does start from', () => {
  const r = canMove('case', CASES.ok, 'in_production', USERS.prodHead);
  assert.equal(r.code, CODES.WRONG_STATE);
  assert.match(r.reason, /from released, not from created/);
});

test('the right move by the wrong role names who does make it', () => {
  const r = canMove('plan', PLANS.waiting, 'approved', USERS.planner, {
    password_reentered: true, approver_name: 'x', payload_fingerprint: 'y',
  });
  assert.equal(r.code, CODES.NOT_YOURS_TO_MOVE);
  assert.match(r.reason, /is for dentist/);
});

// --- the rule the whole chain exists for -----------------------------------

test('nothing is made for a case whose plan has no approval', () => {
  const r = canMove('print_order', { state: 'scheduled' }, 'printing', USERS.operator, {
    plan: PLANS.bareDraft, lots: [LOTS.inUse],
  });
  assert.ok(!r.ok);
  assert.match(r.reason, /no medicolegal approval/);
});

test('a plan marked approved with no sealed approval is not trusted', () => {
  const r = canMove('print_order', { state: 'scheduled' }, 'printing', USERS.operator, {
    plan: PLANS.approvedUnsealed, lots: [LOTS.inUse],
  });
  assert.ok(!r.ok);
  assert.match(r.reason, /carries no sealed approval/);
});

test('a properly approved plan lets production start', () => {
  const r = canMove('print_order', { state: 'scheduled' }, 'printing', USERS.operator, {
    plan: PLANS.approved, lots: [LOTS.inUse],
  });
  assert.ok(r.ok, r.reason);
});

// --- approval is personal --------------------------------------------------

test('an approval without the password re-entered is refused', () => {
  const r = canMove('plan', PLANS.waiting, 'approved', USERS.dentist, {
    approver_name: 'Dr A', payload_fingerprint: 'abc',
  });
  assert.ok(!r.ok);
  assert.match(r.reason, /password re-entered/);
});

test('an approval without a fingerprint of what was approved is refused', () => {
  const r = canMove('plan', PLANS.waiting, 'approved', USERS.dentist, {
    password_reentered: true, approver_name: 'Dr A',
  });
  assert.ok(!r.ok);
  assert.match(r.reason, /fingerprint/);
});

// The checklist, added 08-12-2026 on Gaurav's instruction: "it strengthens
// the medicolegal record." Only what is on the plan is asked about, so a
// plan with no IPR and no attachments needs the one tick that always
// applies — that the dentist watched the plan they are approving.
test('an approval without the dentist confirming they watched the plan is refused', () => {
  const r = canMove('plan', PLANS.waiting, 'approved', USERS.dentist, {
    password_reentered: true, approver_name: 'Dr A', payload_fingerprint: 'abc',
  });
  assert.ok(!r.ok);
  assert.match(r.reason, /watched the 3D plan/);
});

test('a complete approval passes', () => {
  const r = canMove('plan', PLANS.waiting, 'approved', USERS.dentist, {
    password_reentered: true,
    approver_name: 'Dr A',
    payload_fingerprint: 'abc',
    checks: { film_watched: true },
  });
  assert.ok(r.ok, r.reason);
});

// A plan that takes enamel is asked about its IPR, and a plan that does not
// is not. A tick demanded where there is nothing to review teaches the
// dentist that these ticks are a formality, and a formality turns "I did not
// check that" into a signed statement that they did.
test('the checklist asks about IPR only when the plan has IPR on it', () => {
  const base = {
    password_reentered: true, approver_name: 'Dr A', payload_fingerprint: 'abc',
    checks: { film_watched: true },
  };
  const withIpr = { ...PLANS.waiting, ipr_chart: [{ between: '13-12', mm: 0.3, stage: 7 }] };

  const refused = canMove('plan', withIpr, 'approved', USERS.dentist, base);
  assert.ok(!refused.ok);
  assert.match(refused.reason, /IPR chart/);

  const ticked = canMove('plan', withIpr, 'approved', USERS.dentist, {
    ...base, checks: { film_watched: true, ipr_reviewed: true },
  });
  assert.ok(ticked.ok, ticked.reason);
});

test('the checklist asks about attachments only when the plan bonds them', () => {
  const base = {
    password_reentered: true, approver_name: 'Dr A', payload_fingerprint: 'abc',
    checks: { film_watched: true },
  };
  const withAtt = { ...PLANS.waiting, attachments: [{ tooth: '13', stage: 4 }] };

  const refused = canMove('plan', withAtt, 'approved', USERS.dentist, base);
  assert.ok(!refused.ok);
  assert.match(refused.reason, /which teeth/);

  const ticked = canMove('plan', withAtt, 'approved', USERS.dentist, {
    ...base, checks: { film_watched: true, attachments_reviewed: true },
  });
  assert.ok(ticked.ok, ticked.reason);
});

// --- the planted faults, one by one ---------------------------------------

test('a case with no prescription sheet cannot be marked records complete', () => {
  const r = canMove('case', CASES.noRx, 'records_complete', USERS.dentist, { record_count: 2 });
  assert.match(r.reason, /no chief concern/);
});

test('a case with nothing uploaded cannot be marked records complete', () => {
  // Counted from the files that exist. The case used to carry a list of
  // record names, so a case could say it had records while the drawer was
  // empty — which is the fault this portal's count-it-do-not-copy-it rule
  // exists to prevent.
  const r = canMove('case', CASES.ok, 'records_complete', USERS.dentist, { record_count: 0 });
  assert.ok(!r.ok);
  assert.match(r.reason, /No records have been uploaded/);
});

test('an onboarding missing its non-disclosure agreement cannot be proposed', () => {
  const r = canMove('partner', PARTNERS.dentique, 'proposed', USERS.programHead);
  assert.match(r.reason, /cannot go live without: a signed nda/);
});

test('an unreviewed onboarding cannot be proposed', () => {
  const r = canMove('partner', PARTNERS.smilenest, 'proposed', USERS.programHead);
  assert.match(r.reason, /has not reviewed/);
});

test('empanelment takes two signatures, and neither can give both', () => {
  // 03-12-2026: the program head proposes, Admin makes it live. Before that
  // the program head did both in one press, and the two halves of this test
  // are what stop it quietly becoming one again.
  const hers = canMove('partner', PARTNERS.coastal, 'proposed', USERS.programHead);
  assert.ok(hers.ok, hers.reason);
  assert.ok(!canMove('partner', PARTNERS.coastal, 'live', USERS.programHead).ok);

  const proposed = { ...PARTNERS.coastal, state: 'proposed' };
  const his = canMove('partner', proposed, 'live', USERS.admin);
  assert.ok(his.ok, his.reason);
  assert.ok(!canMove('partner', proposed, 'proposed', USERS.admin).ok);

  // And Admin cannot skip the proposal.
  const skipped = canMove('partner', PARTNERS.coastal, 'live', USERS.admin);
  assert.ok(!skipped.ok);
  assert.match(skipped.reason, /not from in_onboarding/);
});

test('a lot with no test certificate is not released into use', () => {
  const r = canMove('material_lot', LOTS.refused, 'in_use', USERS.inventory);
  assert.match(r.reason, /without its test certificate/);
});

test('a lot on hold cannot go into a batch', () => {
  // Asked of the guard itself rather than through canMove. The material
  // check is stood down for phase 1, which has no stock module for it to
  // look at — but the rule is not gone, and this is what proves it still
  // works the day stock arrives.
  const r = GUARDS.material_available({ state: 'open' }, { lots: [LOTS.onHold] });
  assert.ok(!r.ok);
  assert.match(r.reason, /LOT-2611-C is on_hold/);
});

test('the material check is stood down for phase 1, and says so', () => {
  // A batch with no material at all would be refused if the check were
  // running. It passes, and the permission carries the note, so an audit row
  // can tell a check that was switched off from a check that found nothing.
  const r = canMove('batch', { state: 'open' }, 'printing', USERS.prodHead, {
    lots: [], machine: MACHINES.trimmer1, now: NOW,
  });
  assert.ok(r.ok, r.reason);
  assert.deepEqual(r.note?.guards_stood_down, ['material_available']);
});

test('a machine past its calibration date cannot be used', () => {
  const r = canMove('batch', { state: 'open' }, 'printing', USERS.operator, {
    lots: [LOTS.inUse], machine: MACHINES.trimmer2, now: NOW,
  });
  assert.match(r.reason, /past its calibration date/);
});

test('a box with no pack photograph is not closed', () => {
  const r = canMove('box', BOXES.building, 'closed', USERS.dispatch, {
    quality_results: [{ result: 'pass' }],
  });
  assert.match(r.reason, /photograph of what went into it/);
});

test('a box with failed sets is not closed, and the count is named', () => {
  const r = canMove('box', BOXES.building, 'closed', USERS.dispatch, {
    pack_photo_count: 1,
    quality_results: [{ result: 'pass' }, { result: 'reject' }, { result: 'reject' }],
  });
  assert.match(r.reason, /2 sets did not pass quality/);
});

test('a box with no waybill is not handed over', () => {
  const r = canMove('box', BOXES.closed, 'handed_over', USERS.dispatch);
  assert.match(r.reason, /without a waybill/);
});

// Reversed 06-12-2026 with SETTINGS.einvoicing: e-invoicing begins at ₹5
// crore of turnover and this billing entity is below it, so demanding the
// number from every invoice meant none could be sent or paid. The demanding
// half is held in pricing.test.js by passing the flag.
test('an invoice files with no e-invoice number while e-invoicing is off', () => {
  const r = canMove('invoice', INVOICES.raised, 'filed', USERS.accounts);
  assert.equal(r.ok, true, r.reason);
});

test('with e-invoicing on, filing demands the number again', () => {
  const r = canMove('invoice', INVOICES.raised, 'filed', USERS.accounts, { einvoicing: true });
  assert.match(r.reason, /no e-invoice number/);
});

test('an invoice is not marked paid until it is fully matched', () => {
  const short = canMove('invoice', INVOICES.sent, 'paid', USERS.accounts, { matched_paise: 1000000 });
  assert.match(short.reason, /not fully paid: 1000000 of 1240000/);
  const full = canMove('invoice', INVOICES.sent, 'paid', USERS.accounts, { matched_paise: 1240000 });
  assert.ok(full.ok, full.reason);
});

test('a cancelled invoice names its replacement', () => {
  const r = canMove('invoice', INVOICES.raised, 'cancelled', USERS.accounts, {
    reason: 'wrong price list applied',
  });
  assert.match(r.reason, /names the invoice that replaces it/);
});

test('a ticket reopens within the window and not after it', () => {
  assert.ok(canMove('ticket', TICKETS.closedRecently, 'reopened', USERS.partnerA, { now: NOW }).ok);
  const late = canMove('ticket', TICKETS.closedLongAgo, 'reopened', USERS.support, { now: NOW });
  assert.match(late.reason, /reopens within 7 days/);
});

test('a print order cannot be cancelled once sets are made', () => {
  const r = canMove('print_order', { state: 'scheduled' }, 'cancelled', USERS.prodHead, {
    reason: 'partner asked to stop', sets_made: 4,
  });
  assert.match(r.reason, /sets have already been made/);
});

test('a non-conformance closes only with evidence', () => {
  const r = canMove('nonconformance', { state: 'checked', evidence: [] }, 'closed', USERS.quality);
  assert.match(r.reason, /evidence that the action worked/);
});

// --- a change with no reason ----------------------------------------------

test('a state change that needs a reason refuses a blank one', () => {
  const r = canMove('partner', { ...PARTNERS.coastal, state: 'live' }, 'on_hold', USERS.admin, {
    reason: 'x',
  });
  assert.match(r.reason, /at least five characters/);
});

// --- the patch the move produces ------------------------------------------

test('a move returns a patch and an audit event, and writes nothing itself', () => {
  const r = move('case', CASES.ok, 'records_complete', USERS.dentist, { now: NOW, record_count: 2 });
  assert.ok(r.ok);
  assert.equal(r.patch.state, 'records_complete');
  assert.equal(r.patch.state_changed_at, NOW);
  assert.equal(r.patch.state_changed_by, 'u-22');
  assert.equal(r.audit.before, 'created');
  assert.equal(r.audit.after, 'records_complete');
  // The readable reference, not the database id — that is what a person
  // searches the trail with.
  assert.equal(r.audit.id, 'AVM-2026-0884');
  assert.equal(r.audit.entity_id, 'c-884');
  // The fixture is untouched.
  assert.equal(CASES.ok.state, 'created');
});

// --- what the interface draws ---------------------------------------------

test('next states offers only what this user could do', () => {
  // The dentist raises the case and says its records are complete; the
  // partner no longer does either.
  const forDentist = nextStates('case', CASES.ok, USERS.dentist, { now: NOW }).map((x) => x.to);
  assert.ok(forDentist.includes('records_complete'));
  assert.ok(!forDentist.includes('in_production'));

  const forPartner = nextStates('case', CASES.ok, USERS.partnerA, { now: NOW }).map((x) => x.to);
  assert.ok(!forPartner.includes('records_complete'), 'the partner was offered a clinical move');

  const forAccounts = nextStates('case', CASES.ok, USERS.accounts, { now: NOW });
  assert.equal(forAccounts.length, 0, 'Accounts moves no case');
});

// --- the system owner -----------------------------------------------------

test('Super Admin may make any move, because otherwise it can move nothing', () => {
  // Every `by` list names the desk that owns the move, and none of them names
  // super_admin. Without an explicit rule the one account that has to be able
  // to unstick anything could not move a case out of 'created'.
  assert.ok(canMove('case', CASES.ok, 'records_complete', USERS.super, { record_count: 2 }).ok);
  assert.ok(canMove('partner', { ...PARTNERS.coastal, state: 'live' }, 'on_hold', USERS.super,
    { reason: 'a reason long enough' }).ok);
  assert.ok(canMove('batch', { state: 'open' }, 'printing', USERS.super, {
    lots: [LOTS.inUse], machine: MACHINES.trimmer1, now: NOW,
  }).ok);
});

test('Super Admin still cannot seal an approval', () => {
  // Seniority does not buy the medicolegal approval. From 03-12-2026 it is
  // the treating dentist's and nobody else's, at any level — including the
  // orthodontist who used to hold it.
  const r = canMove('plan', PLANS.waiting, 'approved', USERS.super, {
    password_reentered: true, approver_name: 'Super Admin', payload_fingerprint: 'x',
  });
  assert.ok(!r.ok);
  assert.equal(r.code, CODES.NOT_YOURS_TO_MOVE);
  assert.match(r.reason, /is for dentist/);
});

test('the guards still apply to Super Admin', () => {
  // Being able to make the move is not being able to skip the conditions.
  const r = canMove('case', CASES.noRx, 'records_complete', USERS.super, { record_count: 2 });
  assert.ok(!r.ok);
  assert.match(r.reason, /no chief concern/);
});

// --- empanelment rests on signed papers, not on typed words ---------------
//
// Added 05-12-2026. The go-live guard read two free-text fields that the
// create form filled in, so typing the word "yes" into each took an account
// live with nothing signed. The portal held the real evidence all along.

test('an account cannot go live on a paper nobody signed', () => {
  const typed = {
    state: 'proposed', reviewed_by: 'u-05', gstin: '27AAAAA0000A1Z5',
    // What the old guard was satisfied by.
    agreement: 'yes', nda: 'yes', esigns: [],
  };
  const r = move('partner', typed, 'live', { role: 'admin', id: 'u-02' });
  assert.equal(r.ok, false);
  assert.match(r.reason, /a signed agreement/);
  assert.match(r.reason, /a signed nda/);
});

test('a paper sent but not signed is not a paper', () => {
  const out = {
    state: 'proposed', reviewed_by: 'u-05', gstin: '27AAAAA0000A1Z5',
    esigns: [
      { paper: 'agreement', document_id: 'd1', state: 'sent', file_id: null },
      { paper: 'nda', document_id: 'd2', state: 'signed', file_id: 'f2' },
    ],
  };
  const r = move('partner', out, 'live', { role: 'admin', id: 'u-02' });
  assert.equal(r.ok, false);
  assert.match(r.reason, /a signed agreement/);
});

test('a signed row with no file behind it is not a paper either', () => {
  const hollow = {
    state: 'proposed', reviewed_by: 'u-05', gstin: '27AAAAA0000A1Z5',
    esigns: [
      { paper: 'agreement', document_id: 'd1', state: 'signed', file_id: null },
      { paper: 'nda', document_id: 'd2', state: 'signed', file_id: 'f2' },
    ],
  };
  const r = move('partner', hollow, 'live', { role: 'admin', id: 'u-02' });
  assert.equal(r.ok, false);
  assert.match(r.reason, /a signed agreement/);
});

test('both papers signed, with the files behind them, goes live', () => {
  const done = {
    state: 'proposed', reviewed_by: 'u-05', gstin: '27AAAAA0000A1Z5',
    esigns: [
      { paper: 'agreement', document_id: 'd1', state: 'signed', file_id: 'f1' },
      { paper: 'nda', document_id: 'd2', state: 'signed', file_id: 'f2' },
    ],
  };
  const r = move('partner', done, 'live', { role: 'admin', id: 'u-02' });
  assert.equal(r.ok, true, r.reason);
});
