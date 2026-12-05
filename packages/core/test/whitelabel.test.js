// White label: the partner's brand on everything, and ours nowhere.
//
// On a white-label account our planners do the work and do not appear. Every
// artefact that leaves the portal towards that account's dentist is a place
// our name can leak, so there is one place that answers whose name goes on a
// thing, and these tests hold it to that.

import test from 'node:test';
import assert from 'node:assert/strict';

import { brandFor, move, SETTINGS, LIFECYCLES } from '../src/index.js';

const ours = { white_label: false };
const theirs = { white_label: true };
const kit = {
  state: 'approved', version: 2, brand_name: 'Coastal Clear',
  support_contact: '+91 90000 11111',
};

test('an ordinary account carries our brand', () => {
  const b = brandFor(ours, null, SETTINGS);
  assert.equal(b.name, 'AVMSmiles');
  assert.equal(b.white_label, false);
});

test('a white-label account carries the partner\'s brand, and its support contact', () => {
  const b = brandFor(theirs, kit, SETTINGS);
  assert.equal(b.name, 'Coastal Clear');
  assert.equal(b.support, '+91 90000 11111');
  assert.equal(b.kit_version, 2);
  assert.equal(b.ready, true);
});

test('a white-label account with no approved kit is not ready, and still not ours', () => {
  for (const half of [null, { state: 'draft', brand_name: 'Coastal Clear' },
    { state: 'proof', brand_name: 'Coastal Clear' }]) {
    const b = brandFor(theirs, half, SETTINGS);
    assert.equal(b.ready, false, 'a half-made kit was treated as ready');
    assert.equal(b.white_label, true);
  }
});

test('nothing that leaves a white-label account carries one of our names', () => {
  const b = brandFor(theirs, kit, SETTINGS);
  const text = JSON.stringify(b).toLowerCase();
  for (const name of ['avmsmiles', 'avmaligners', 'flexismile']) {
    assert.ok(!text.includes(name), `${name} appears on a white-label artefact`);
  }
});

// --- the gates before anything is printed ---------------------------------

const mkKit = (over = {}) => ({
  state: 'draft',
  brand_name: 'Coastal Clear',
  logo_file_id: 'f-logo',
  logo_reversed_file_id: 'f-logo-rev',
  artwork_file_id: 'f-art',
  approver_name: 'Ms. Coastal Owner',
  rights_declared_at: new Date('2026-12-05'),
  colours: [{ name: 'Coastal blue', pantone: '2935 C' }],
  support_contact: '+91 90000 11111',
  ...over,
});
const admin = { role: 'admin', id: 'u-02' };

test('a half-built kit does not go for checking, and the refusal names what is missing', () => {
  const r = move('brand_kit', mkKit({ logo_file_id: null, colours: [] }), 'prepress', admin);
  assert.equal(r.ok, false);
  assert.match(r.reason, /the logo, as vector/);
  assert.match(r.reason, /at least one brand colour/);
});

test('a complete kit goes for checking', () => {
  assert.equal(move('brand_kit', mkKit(), 'prepress', admin).ok, true);
});

test('a prepress check is not passed without a written report', () => {
  const checking = mkKit({ state: 'prepress' });
  assert.equal(move('brand_kit', checking, 'proof', admin).ok, false);
  assert.equal(
    move('brand_kit', { ...checking, prepress_note: 'CMYK, bleed and outlines all correct.' }, 'proof', admin).ok,
    true,
  );
});

test('a sample is approved on the sample, not on the proof', () => {
  const sample = mkKit({ state: 'sample', proof_file_id: 'f-proof' });
  const no = move('brand_kit', sample, 'approved', admin);
  assert.equal(no.ok, false);
  assert.match(no.reason, /approved on the sample/);
  assert.equal(
    move('brand_kit', { ...sample, sample_photo_file_id: 'f-shot' }, 'approved', admin).ok,
    true,
  );
});

test('every rejection back to draft has to say why', () => {
  for (const from of ['prepress', 'proof', 'sample']) {
    const r = move('brand_kit', mkKit({ state: from }), 'draft', admin);
    assert.equal(r.ok, false, `a kit went back from ${from} with no reason`);
  }
});

test('the partner approves its own brand, and does not run our prepress check', () => {
  const partner = { role: 'partner', id: 'u-07', partner_id: 'p-coastal' };
  // Theirs: the proof and the sample are what they will be judged by.
  assert.equal(
    move('brand_kit', mkKit({ state: 'sample', sample_photo_file_id: 'f-shot' }), 'approved', partner).ok,
    true,
  );
  // Ours: the prepress check is our work, and its report is what they are given.
  const ourStep = move('brand_kit', mkKit({ state: 'prepress', prepress_note: 'all correct' }), 'proof', partner);
  assert.equal(ourStep.ok, false);
});

test('a kit is superseded rather than edited once it is approved', () => {
  const life = LIFECYCLES.brand_kit;
  const fromApproved = life.moves.filter((m) => m.from.includes('approved'));
  assert.deepEqual(fromApproved.map((m) => m.to), ['superseded']);
});

// --- what the trade sends back --------------------------------------------
//
// Added 05-12-2026 after reading how brands are actually handed to printers.
// These three are the commonest reasons a job goes back to the client, and
// none of them was being asked for.

test('a logo in one version only is not enough for a white box', () => {
  const r = move('brand_kit', mkKit({ logo_reversed_file_id: null }), 'prepress', admin);
  assert.equal(r.ok, false);
  assert.match(r.reason, /reversed or single-colour/);
});

test('somebody has to say the marks are theirs to give', () => {
  const r = move('brand_kit', mkKit({ rights_declared_at: null }), 'prepress', admin);
  assert.equal(r.ok, false);
  assert.match(r.reason, /theirs to give/);
});

test('one named person signs off production, not a committee', () => {
  const r = move('brand_kit', mkKit({ approver_name: null }), 'prepress', admin);
  assert.equal(r.ok, false);
  assert.match(r.reason, /one person who signs off/);
});
