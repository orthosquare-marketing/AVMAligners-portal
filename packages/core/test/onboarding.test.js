// Empanelment in stages, and who owns which field.
//
// The stage is counted from the account, never stored: there is no field to
// set and none to drift, and a correction moves the stage by itself.

import test from 'node:test';
import assert from 'node:assert/strict';

import { stageOf, outstanding, mayEdit, FROZEN_FIELDS, PROGRAM_HEAD_FIELDS } from '../src/index.js';

const signed = (paper) => ({
  paper, document_id: `d-${paper}`, state: 'signed', file_id: `f-${paper}`,
});
const sent = (paper) => ({
  paper, document_id: `d-${paper}`, state: 'sent', file_id: null,
});

// --- the stages -----------------------------------------------------------

test('a new account is at the preliminary stage', () => {
  assert.equal(stageOf({ state: 'in_onboarding', name: 'Sample Partner' }), 'preliminary');
});

test('settled terms move it to papers', () => {
  const p = { state: 'in_onboarding', credit_limit_paise: 0 };
  // Zero is an answer. Null is nobody having looked.
  assert.equal(stageOf(p), 'papers');
  assert.equal(stageOf({ ...p, credit_limit_paise: null }), 'preliminary');
});

test('a paper out for signature moves it to signing', () => {
  assert.equal(stageOf({
    state: 'in_onboarding', credit_limit_paise: 500000, esigns: [sent('agreement')],
  }), 'signing');
});

test('both papers signed moves it to review', () => {
  assert.equal(stageOf({
    state: 'in_onboarding', credit_limit_paise: 500000,
    esigns: [signed('agreement'), signed('nda')],
  }), 'review');
});

test('a live account is at the last stage whatever else it says', () => {
  assert.equal(stageOf({ state: 'live' }), 'live');
});

test('the stage follows a correction without being set', () => {
  const p = { state: 'in_onboarding', credit_limit_paise: 500000, esigns: [] };
  assert.equal(stageOf(p), 'papers');
  // Accounts takes the terms back off; the stage goes back on its own.
  assert.equal(stageOf({ ...p, credit_limit_paise: null }), 'preliminary');
});

// --- what is outstanding --------------------------------------------------

test('what is left is said in words somebody can act on', () => {
  const left = outstanding({
    state: 'in_onboarding', credit_limit_paise: 500000, gstin: null,
    esigns: [sent('agreement')],
  });
  assert.ok(left.some((s) => s.includes('GSTIN')));
  assert.ok(left.some((s) => s.includes('out for signature')));
  assert.ok(left.some((s) => s.includes('signed nda')));
  assert.ok(left.some((s) => s.includes('review')));
});

test('a finished onboarding has nothing outstanding', () => {
  assert.deepEqual(outstanding({
    state: 'proposed', gstin: '27AAAAA0000A1Z5', reviewed_by: 'u-05',
    esigns: [signed('agreement'), signed('nda')],
  }), []);
});

// --- who owns which field -------------------------------------------------

const member = { role: 'sales_member' };
const head = { role: 'sales_program_head' };
const draft = { state: 'in_onboarding' };
const live = { state: 'live' };

test('the desk keeps its own account\'s details right, no reason needed while drafting', () => {
  assert.equal(mayEdit(member, ['name', 'city'], draft).ok, true);
});

test('a correction to a live account has to say why', () => {
  const no = mayEdit(member, ['city'], live);
  assert.equal(no.ok, false);
  assert.equal(no.code, 'NEEDS_REASON');
  assert.equal(mayEdit(member, ['city'], live, 'the registered office moved').ok, true);
});

test('what an account is belongs to the program head', () => {
  for (const field of PROGRAM_HEAD_FIELDS) {
    const no = mayEdit(member, [field], draft, 'a good enough reason');
    assert.equal(no.ok, false, `${field} was not the program head's`);
    assert.equal(no.code, 'FORBIDDEN');
    assert.equal(mayEdit(head, [field], draft, 'a good enough reason').ok, true);
  }
});

test('even the program head says why those change', () => {
  const no = mayEdit(head, ['engagements'], draft);
  assert.equal(no.ok, false);
  assert.equal(no.code, 'NEEDS_REASON');
});

test('the reference and the credit trail are not edited by anybody', () => {
  for (const field of FROZEN_FIELDS) {
    const no = mayEdit({ role: 'super_admin' }, [field], draft, 'a good enough reason');
    assert.equal(no.ok, false, `${field} was editable`);
    assert.equal(no.code, 'FROZEN');
  }
});

test('an unknown role edits nothing', () => {
  assert.equal(mayEdit({ role: 'nobody' }, ['name'], draft).ok, false);
});
