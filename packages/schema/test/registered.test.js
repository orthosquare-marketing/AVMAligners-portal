// Is every model the portal declares actually in the list the portal boots
// from?
//
// Written 06-12-2026, after the `Notice` model took CI's portal down with
// `Cannot read properties of undefined (reading 'createIndexes')`.
//
// The shape of it is worth understanding, because nothing local caught it.
// A model lives in records.js and is exported; the server builds its store
// from `ALL_RECORDS`, a hand-written object naming each one. `Notice` was
// added to the file and not to the object, so:
//
//   - `npm test` passed — the suite runs on the in-memory store and never
//     touches a mongoose model
//   - the dev portal passed — `dev-no-db.mjs` is the in-memory store too
//   - `npm run build` passed — it does not look at the server
//   - `demo-data.mjs --check` passed — it iterates the records it knows of,
//     so a missing one is silently absent rather than wrong
//   - `npm run walk` passed — against the dev portal
//
// Every check green, and the real server would not start. These two tests
// are the cheapest possible answer: the lists have to agree with the file,
// and nothing in a map may be undefined.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import mongoose from 'mongoose';

import * as records from '../src/records.js';

test('every model declared in records.js is in ALL_RECORDS', () => {
  const { ALL_RECORDS } = records;

  // Everything exported that is a mongoose model. `instanceof` is no use
  // here — a model is a function — so this asks whether it behaves like one.
  const declared = Object.entries(records)
    .filter(([name, v]) => name !== 'ALL_RECORDS'
      && typeof v === 'function'
      && v.prototype instanceof mongoose.Model)
    .map(([name]) => name);

  assert.ok(declared.length > 20, `only found ${declared.length} models; the scan is wrong`);

  const missing = declared.filter((name) => !ALL_RECORDS[name]);
  assert.deepEqual(
    missing, [],
    `declared but not in ALL_RECORDS, so the portal will not boot: ${missing.join(', ')}`,
  );
});

test('nothing in ALL_RECORDS is undefined', () => {
  // The failure mode this actually produced: a key present with no value.
  // The server calls createIndexes() on each and dies on the first hole.
  const holes = Object.entries(records.ALL_RECORDS)
    .filter(([, v]) => !v)
    .map(([k]) => k);
  assert.deepEqual(holes, [], `ALL_RECORDS has holes: ${holes.join(', ')}`);
});

test('every model names a collection, and no two name the same one', () => {
  const seen = new Map();
  const clashes = [];
  for (const [name, model] of Object.entries(records.ALL_RECORDS)) {
    const collection = model?.collection?.collectionName;
    if (!collection) { clashes.push(`${name}: names no collection`); continue; }
    if (seen.has(collection)) clashes.push(`${name} and ${seen.get(collection)} both write ${collection}`);
    seen.set(collection, name);
  }
  assert.deepEqual(clashes, [], clashes.join('\n  '));
});
