// Making the database agree with the model file.
//
// An index already present under different options used to be warned about
// and left alone. On 07-12-2026 that cost a live feature: `patient_code`
// became optional, the model dropped `unique` from the index over it, and
// Atlas kept the old unique one because the name matched. Nothing failed at
// boot and nothing failed in any test, because the in-memory store has no
// indexes at all. The first sign would have been a dentist refused their
// second patient with no clinic number.
//
// No mongod can run in the build environment, so what is tested here is the
// one part that can be: reading the index's name out of the sentence Mongo
// writes, because that is what decides whether the portal rebuilds the
// index or shrugs.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { conflictingIndexName } from '../src/server.js';

test('the index name is read out of the conflict Mongo actually sent', () => {
  // Verbatim from the live deploy of 07-12-2026, which is the whole reason
  // this exists. A paraphrase would not have proved anything.
  const real = {
    code: 85,
    message: 'An existing index has the same name as the requested index. '
      + 'When index names are not specified, they are auto generated and can '
      + 'cause conflicts. Please refer to our documentation. Requested index: '
      + '{ v: 2, key: { partner_id: 1, patient_code: 1 }, '
      + 'name: "partner_id_1_patient_code_1", background: true }, '
      + 'existing index: { v: 2, unique: true, key: { partner_id: 1, patient_code: 1 }, '
      + 'name: "partner_id_1_patient_code_1", background: true }',
  };
  assert.equal(conflictingIndexName(real), 'partner_id_1_patient_code_1');
});

test('the older wording is read too', () => {
  assert.equal(
    conflictingIndexName({ code: 86, message: "An existing index 'ref_1' has the same name" }),
    'ref_1',
  );
});

test('a sentence with no name in it leaves the index alone', () => {
  // The caller falls back to warning and carrying on, which is what it did
  // before any of this. Returning something invented would make it drop an
  // index nobody named.
  for (const message of ['Index build failed', '', undefined]) {
    assert.equal(conflictingIndexName({ code: 85, message }), null);
  }
  assert.equal(conflictingIndexName(null), null);
  assert.equal(conflictingIndexName({}), null);
});
