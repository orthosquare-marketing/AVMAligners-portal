// The prescription, as a sheet.
//
// It was one free-text box until 05-12-2026, and a planner read that box and
// built a treatment from it. These tests are about the four things that have
// no safe default — the chief concern, the diagnosis, IPR and attachments —
// and about the ones that deliberately do.

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  runGuards, OCCLUSAL_CLASSES, IPR_INTENTS, ATTACHMENT_INTENTS,
  MIDLINE_INTENTS, VERTICAL_INTENTS, ARCH_FORMS, CROSSBITE_SITES,
} from '../src/index.js';

const full = {
  chief_concern: 'Crowding, upper anteriors', aligners_expected: 24,
  canine_right: 'class_1', canine_left: 'class_2',
  molar_right: 'class_1', molar_left: 'class_1',
  ipr: 'anterior_only', attachments: 'as_needed',
};

const check = (rx, rest = {}) => runGuards(['prescription_present'], { rx, ...rest }, {});

test('a filled sheet is enough to plan from', () => {
  assert.equal(check(full).ok, true);
});

test('only what the dentist alone can supply is asked for', () => {
  // Rewritten 07-12-2026. The guard used to demand four things: the chief
  // concern, the canine and molar relationship on both sides, IPR and
  // attachments — each with a careful sentence about why it mattered.
  //
  // Dr. Kanchan, who plans these cases, said on the call what she actually
  // needs, and the clinical findings are not on the list: "canine
  // relationship, molar relationship, all these things are not mandatory."
  // A planner reads the occlusion off the OPG and the intraoral
  // photographs — that is what they are for.
  //
  // The cost was backwards. Twelve compulsory dropdowns do not produce a
  // better prescription; they produce a dentist picking the first option in
  // each to get past the screen, and a planner reading findings nobody
  // examined. A blank field is visibly blank. A field filled in to pass a
  // gate looks exactly like a finding.
  for (const [field, words] of [
    ['chief_concern', /no chief concern/],
    ['aligners_expected', /how many aligners/],
  ]) {
    const r = check({ ...full, [field]: null });
    assert.equal(r.ok, false, `a sheet with no ${field} was accepted`);
    assert.match(r.reason, words);
  }

  // And the findings are genuinely optional now, not merely unenforced
  // somewhere else: a sheet with none of them plans.
  const bare = check({
    chief_concern: 'Crowding, upper anteriors',
    aligners_expected: 24,
  });
  assert.equal(bare.ok, true, bare.reason);
});

test('the expected count is the dentist\'s to give, not the planner\'s to guess', () => {
  // The one clinical number a planner cannot read off a photograph: what
  // the patient has already been quoted. A plan that comes back at twice
  // the number is a conversation in the chair, not a correction here.
  const r = check({ ...full, aligners_expected: null });
  assert.match(r.reason, /cannot know what the patient has been quoted/);
});


test('the notes box still answers for the chief concern', () => {
  // A dentist who wrote it in prose rather than in the field has still said
  // it. Refusing them would teach people to type a word into the field to
  // get past it, which is worse than reading the prose.
  const { chief_concern, ...rest } = full;
  assert.equal(check(rest, { prescription: 'Patient unhappy with upper crowding.' }).ok, true);
});

test('what the dentist did not mention is left alone, not refused', () => {
  // Midline, overbite, overjet and arch form all have a safe default: a
  // dentist who did not mention them wants them left as they are. Insisting
  // on them turns the form into something people click through.
  assert.equal(check(full).ok, true);
  for (const field of ['midline_upper', 'overbite', 'overjet', 'arch_form_lower']) {
    assert.equal(full[field], undefined, `${field} is set in the fixture, so this proves nothing`);
  }
});

test('no sheet at all is refused, and so is an empty one', () => {
  assert.equal(check(undefined).ok, false);
  assert.equal(check({}).ok, false);
  assert.equal(runGuards(['prescription_present'], {}, {}).ok, false);
});

// --- the vocabulary -------------------------------------------------------

test('the clinical lists are in the spine, and say what a clinician would say', () => {
  assert.deepEqual(OCCLUSAL_CLASSES, ['class_1', 'class_2', 'class_3']);
  // 'none' first: the restrictive answer is the one a dentist is most often
  // reaching for, and the one they most often forget to write down.
  assert.equal(IPR_INTENTS[0], 'none');
  assert.ok(ATTACHMENT_INTENTS.includes('none'));
  // Maintain is a real answer on all three, not an absence of one.
  for (const list of [MIDLINE_INTENTS, VERTICAL_INTENTS, ARCH_FORMS]) {
    assert.ok(list.includes('maintain'), `${list.join('/')} has no 'maintain'`);
  }
  // A crossbite is sided, because one side crossing is the common case.
  assert.deepEqual(CROSSBITE_SITES, ['anterior', 'posterior_left', 'posterior_right']);
});
