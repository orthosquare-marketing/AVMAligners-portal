// The two guards a case panel answers for itself.
//
// When a dentist has a case with nothing uploaded, the screen disables "the
// records are complete" and prints the server's own refusal beside it. It can
// only do that for guards that read the case and the number of records —
// everything else on this lifecycle turns on a plan, a quality result or a
// partner's credit, none of which the screen holds.
//
// So two things have to stay true, and this is where they are held: those two
// guards must need nothing else, and the move out of `created` must need
// nothing but them. If somebody adds a third guard to that move, the screen
// quietly stops explaining itself — the button stays live and the dentist
// learns about the refusal by pressing it. That is the regression this test
// exists to catch.

import test from 'node:test';
import assert from 'node:assert/strict';

import { LIFECYCLES, runGuards } from '@avm/core';

const ANSWERABLE_HERE = ['records_present', 'prescription_present'];

const theMove = LIFECYCLES.case.moves.find(
  (m) => m.to === 'records_complete' && m.from.includes('created'));

test('the move the dentist makes needs only the guards the screen can answer', () => {
  assert.ok(theMove, 'the created → records_complete move has gone');
  for (const need of theMove.needs ?? []) {
    assert.ok(ANSWERABLE_HERE.includes(need),
      `${need} was added to this move; the case panel cannot answer it, so the control will go back to being pressable with no reason`);
  }
});

test('and those guards decide on the case and the record count alone', () => {
  // No plan, no quality result, no credit rows: if either guard reached for
  // one of those it would throw or answer vacuously here.
  const empty = { ref: 'AVM-2026-0001', state: 'created', rx: {}, prescription: null };
  const no = runGuards(ANSWERABLE_HERE, empty, { record_count: 0 });
  assert.equal(no.ok, false);
  assert.match(no.reason, /records/i, 'the reason shown to the dentist is not about the records');

  const ready = {
    ref: 'AVM-2026-0002',
    state: 'created',
    rx: {
      chief_concern: 'Crowding, upper anteriors', aligners_expected: 24,
      canine_right: 'class_1', canine_left: 'class_1',
      molar_right: 'class_1', molar_left: 'class_1',
      // Both asked for deliberately: enamel taken between teeth cannot be
      // put back, and a patient promised no attachments who finds some is a
      // complaint nobody can answer. Neither has a safe default, so a case
      // without them is not ready however many photographs are on it.
      ipr: 'as_needed', attachments: 'as_needed',
    },
  };
  assert.equal(runGuards(ANSWERABLE_HERE, ready, { record_count: 1 }).ok, true,
    'a case with its records and its prescription is still being held back');
});

test('a case with records but no chief concern is refused for that, not for the records', () => {
  const noRx = { ref: 'AVM-2026-0003', state: 'created', rx: {}, prescription: null };
  const r = runGuards(ANSWERABLE_HERE, noRx, { record_count: 2 });
  assert.equal(r.ok, false);
  assert.match(r.reason, /chief concern|plan it/i);
});
