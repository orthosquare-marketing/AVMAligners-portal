// Who may move a brand kit, and what the screen is allowed to draw.
//
// Written 07-12-2026, walking a custom-box OEM from the sign-in screen. The
// brand kit's controls named their own states — draft, proof, sample — and
// were drawn for whoever had the screen open. The lifecycle says otherwise:
// the digital proof and the printed sample are approved by the **partner**,
// because it is their brand on the box. So the programme head was given an
// "Approve the proof" button that answered 403 every time.
//
// The screen now asks `nextStates`, which is what these tests hold down.

import test from 'node:test';
import assert from 'node:assert/strict';

import { nextStates } from '../src/index.js';

const kitAt = (state, extra = {}) => ({
  _id: 'bk-1', partner_id: 'p-1', version: 1, state,
  brand_name: 'Dentique', support_contact: '+91 90000 00000',
  logo_file_id: 'f-1', logo_reversed_file_id: 'f-2', artwork_file_id: 'f-3',
  colours: [{ name: 'Blue', pantone: '2945 C' }], text_lines: ['Pune'],
  approver_name: 'Dr. R. Shah', rights_declared_at: new Date(),
  ...extra,
});

const toList = (state, user, extra) => nextStates('brand_kit', kitAt(state, extra), user)
  .map((m) => `${m.to}${m.ok ? '' : ':blocked'}`);

const partner = { role: 'partner', partner_id: 'p-1' };
const head = { role: 'sales_program_head' };

test('the partner approves the proof, and the programme head does not', () => {
  assert.ok(toList('proof', partner, { proof_file_id: 'f-9' }).includes('sample'),
    'the partner is not offered the proof approval');
  assert.ok(!toList('proof', head, { proof_file_id: 'f-9' }).includes('sample'),
    'the programme head is still offered a move that answers 403');
});

test('the partner approves the printed sample too', () => {
  assert.ok(toList('sample', partner, { sample_photo_file_id: 'f-9' }).includes('approved'));
  assert.ok(!toList('sample', head, { sample_photo_file_id: 'f-9' }).includes('approved'));
});

test('the prepress pass is ours, not the partner\'s', () => {
  // The press is our side of the work. The partner cannot mark their own
  // artwork print-ready.
  assert.ok(toList('prepress', head, { prepress_note: 'Sits on the dieline.' }).includes('proof'));
  assert.ok(!toList('prepress', partner, { prepress_note: 'Sits on the dieline.' }).includes('proof'));
});

test('a blocked move is still offered, so the screen can say why', () => {
  // This is the whole reason `nextStates` keeps guard-blocked moves: the
  // control is drawn disabled with the reason beside it, rather than
  // vanishing and leaving somebody wondering what to do next.
  const blocked = nextStates('brand_kit', kitAt('prepress'), head).find((m) => m.to === 'proof');
  assert.ok(blocked, 'the prepress pass disappeared instead of being blocked');
  assert.equal(blocked.ok, false);
  assert.match(blocked.reason, /written report/i);

  const noProof = nextStates('brand_kit', kitAt('proof'), partner).find((m) => m.to === 'sample');
  assert.equal(noProof.ok, false);
  assert.match(noProof.reason, /proof/i);

  const noSample = nextStates('brand_kit', kitAt('sample'), partner).find((m) => m.to === 'approved');
  assert.equal(noSample.ok, false);
  assert.match(noSample.reason, /sample/i);
});

test('the lifecycle answers which role, and scope answers whose record', () => {
  // Worth writing down, because the first version of this test asserted
  // that another partner is refused here and failed: a `by` list names
  // roles, so any partner passes it. What keeps p-2 away from p-1's kit is
  // scope — the record is never fetched for them at all, and the route
  // answers 404. Two different questions, answered in two different places
  // on purpose, and a test that confused them would have pushed ownership
  // into the lifecycle where it does not belong.
  const other = { role: 'partner', partner_id: 'p-2' };
  const moves = nextStates('brand_kit', kitAt('proof', { proof_file_id: 'f-9' }), other);
  assert.ok(moves.find((m) => m.to === 'sample')?.ok,
    'the lifecycle has started answering an ownership question');
});
