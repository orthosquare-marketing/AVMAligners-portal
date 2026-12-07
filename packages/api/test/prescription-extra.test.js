// The five prescription fields added on 08-12-2026.
//
// Gaurav asked what the form considers, and then what the major systems ask
// that it did not. Checked rather than invented: Align's own prescription
// guidance prompts for whether there is enough overjet to treat one arch
// only, whether the posterior occlusion is maintained as it is, and whether
// crowding is resolved by expansion, by IPR or by extraction. Its glossary
// defines the other two outright — a pontic is "a temporary false tooth that
// the Provider creates in an aligner", and a passive aligner is "an aligner
// that prevents the teeth on one arch from moving while the opposite arch
// receives active treatment".
//
// All five optional, like the rest of the sheet. These tests are about the
// promise behind them: that a blank stays blank, that the planner can read
// what the dentist chose, and that nonsense is refused.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { portal, call, SEED } from './harness.js';
import { ARCHES_TREATED, TREATMENT_GOALS, CROWDING_PLANS, PASSIVE_ARCHES } from '@avm/core';

const seed = () => portal();

const base = {
  supply_type: 'full', product: 'aligner', declaration: true,
};

test('a dentist can say which arches, the goal, how to make room, and where a pontic goes', async () => {
  const { app, store } = seed();
  const pat = await call(app, 'POST', '/api/patients', {
    as: 'dentist', body: { patient_name: 'Sample Patient Rx' },
  });
  assert.equal(pat.status, 201, JSON.stringify(pat.body));

  const r = await call(app, 'POST', '/api/cases', {
    as: 'dentist',
    body: {
      ...base,
      patient_id: pat.body._id,
      rx: {
        chief_concern: 'Crowding, lower anteriors',
        arches: 'lower_only',
        goal: 'limited',
        crowding_plan: 'ipr',
        passive_arch: 'upper',
        pontics: ['36'],
      },
    },
  });
  assert.equal(r.status, 201, JSON.stringify(r.body));

  const row = store._data.cases.find((c) => c._id === r.body._id);
  assert.equal(row.rx.arches, 'lower_only');
  assert.equal(row.rx.goal, 'limited');
  assert.equal(row.rx.crowding_plan, 'ipr');
  assert.equal(row.rx.passive_arch, 'upper');
  assert.deepEqual(row.rx.pontics, ['36']);
});

test('all five are optional, and a blank stays blank', async () => {
  // An answer the dentist has not given must never look like one they have.
  // A defaulted "both arches" would be a clinical statement nobody made.
  const { app, store } = seed();
  const pat = await call(app, 'POST', '/api/patients', {
    as: 'dentist', body: { patient_name: 'Sample Patient Blank' },
  });
  const r = await call(app, 'POST', '/api/cases', {
    as: 'dentist',
    body: { ...base, patient_id: pat.body._id, rx: { chief_concern: 'Spacing' } },
  });
  assert.equal(r.status, 201, JSON.stringify(r.body));

  const row = store._data.cases.find((c) => c._id === r.body._id);
  for (const k of ['arches', 'goal', 'crowding_plan', 'passive_arch']) {
    assert.equal(row.rx[k] ?? null, null, `${k} was answered for the dentist`);
  }
  assert.deepEqual(row.rx.pontics ?? [], []);
});

test('a word that is not on the list is refused', async () => {
  const { app } = seed();
  const pat = await call(app, 'POST', '/api/patients', {
    as: 'dentist', body: { patient_name: 'Sample Patient Bad' },
  });
  const r = await call(app, 'POST', '/api/cases', {
    as: 'dentist',
    body: { ...base, patient_id: pat.body._id, rx: { arches: 'sideways' } },
  });
  assert.equal(r.status, 400, JSON.stringify(r.body));
});

test('a pontic is a tooth, in FDI, and not free text', async () => {
  const { app } = seed();
  const pat = await call(app, 'POST', '/api/patients', {
    as: 'dentist', body: { patient_name: 'Sample Patient Pontic' },
  });
  const r = await call(app, 'POST', '/api/cases', {
    as: 'dentist',
    body: { ...base, patient_id: pat.body._id, rx: { pontics: ['lower left molar'] } },
  });
  assert.equal(r.status, 400, JSON.stringify(r.body));
});

test('what the dentist chose is readable by somebody else', async () => {
  // The whole point of a field rather than a sentence in the notes box.
  //
  // Read as Admin and not as the planner, because a planner's scope
  // deliberately does not reach a case until its records are complete —
  // they are not meant to start on a case that is still being gathered.
  const { app } = seed();
  const pat = await call(app, 'POST', '/api/patients', {
    as: 'dentist', body: { patient_name: 'Sample Patient Read' },
  });
  const made = await call(app, 'POST', '/api/cases', {
    as: 'dentist',
    body: {
      ...base, patient_id: pat.body._id,
      rx: { chief_concern: 'Crowding', arches: 'upper_only', crowding_plan: 'extraction' },
    },
  });
  assert.equal(made.status, 201, JSON.stringify(made.body));

  const theirs = await call(app, 'GET', `/api/cases/${made.body.ref}`, { as: 'admin' });
  assert.equal(theirs.status, 200, JSON.stringify(theirs.body));
  assert.equal(theirs.body.rx.arches, 'upper_only');
  assert.equal(theirs.body.rx.crowding_plan, 'extraction');
});

test('every option on every list has words for all ten languages', async () => {
  // A dropdown that renders a raw key is a dropdown nobody outside this
  // office can use, and the screens walk cannot see it: a missing key shows
  // as text, not as a crash.
  const { readFile } = await import('node:fs/promises');
  const src = await readFile(
    new URL('../../../apps/web/src/i18n/ui.js', import.meta.url), 'utf8',
  );
  const wanted = [
    ...ARCHES_TREATED.map((v) => `ui.arches_${v}`),
    ...TREATMENT_GOALS.map((v) => `ui.goal_${v}`),
    ...CROWDING_PLANS.map((v) => `ui.crowding_${v}`),
    ...PASSIVE_ARCHES.map((v) => `ui.passive_${v}`),
  ];
  const missing = [];
  for (const key of wanted) {
    const at = src.indexOf(`'${key}':`);
    if (at === -1) { missing.push(`${key} (no key at all)`); continue; }
    const line = src.slice(at, src.indexOf('\n', at));
    const words = (line.match(/'/g) ?? []).length;
    // key quotes (2) plus ten values at two quotes each.
    if (words < 22) missing.push(`${key} (only ${(words - 2) / 2} languages)`);
  }
  assert.deepEqual(missing, [], `prescription options without ten languages:\n  ${missing.join('\n  ')}`);
});
