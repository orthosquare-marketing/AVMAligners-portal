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
  chief_concern: 'Crowding, upper anteriors',
  canine_right: 'class_1', canine_left: 'class_2',
  molar_right: 'class_1', molar_left: 'class_1',
  ipr: 'anterior_only', attachments: 'as_needed',
};

const check = (rx, rest = {}) => runGuards(['prescription_present'], { rx, ...rest }, {});

test('a filled sheet is enough to plan from', () => {
  assert.equal(check(full).ok, true);
});

test('the four with no safe default are each asked for by name', () => {
  for (const [field, words] of [
    ['chief_concern', /no chief concern/],
    ['canine_right', /canine and molar/],
    ['ipr', /interproximal reduction/],
    ['attachments', /attachments/],
  ]) {
    const r = check({ ...full, [field]: null });
    assert.equal(r.ok, false, `a sheet with no ${field} was accepted`);
    assert.match(r.reason, words);
  }
});

test('the refusal for IPR says why there is no assumption to make', () => {
  // The sentence is the point. "Required field" tells a dentist nothing;
  // "enamel cannot be put back" tells them why they are being asked.
  const r = check({ ...full, ipr: null });
  assert.match(r.reason, /cannot be put back/);

  const a = check({ ...full, attachments: null });
  assert.match(a.reason, /complaint/);
});

test('one missing side is told apart from both', () => {
  assert.match(check({ ...full, canine_left: null }).reason, /one side/);
  assert.match(check({
    ...full, canine_left: null, canine_right: null, molar_left: null, molar_right: null,
  }).reason, /both sides/);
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
