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
import { readFile } from 'node:fs/promises';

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

// A record whose states the spine governs must take them from the spine.
//
// Found 07-12-2026. The PriceList model wrote its four state lines out by
// hand with the states listed literally — `['draft', 'live', 'superseded']` —
// instead of spreading `softState('price_list')`. Nothing was wrong with it
// until the lifecycle gained a `submitted` state: the spine then allowed a
// move that mongoose refused, and the route answered 500 to something it was
// entitled to do. The portal disagreeing with itself, in the one place where
// a disagreement cannot be seen by reading either side alone.
//
// softState exists precisely to make that impossible, so this holds every
// model to it.
test('a model does not write out states the spine already holds', async () => {
  const { LIFECYCLES } = await import('@avm/core');
  const src = await readFile(
    new URL('../src/records.js', import.meta.url), 'utf8');

  // Every literal state enum left in the file, with the states it lists.
  const literals = [...src.matchAll(/^\s*state: \{ type: String, enum: \[([^\]]*)\]/gm)]
    .map((m) => m[1].split(',').map((s) => s.trim().replace(/^'|'$/g, '')).filter(Boolean));

  const governed = Object.values(LIFECYCLES).map((l) => [...l.states].sort().join('|'));
  const clashes = literals
    .map((states) => [...states].sort().join('|'))
    .filter((key) => governed.includes(key));

  assert.deepEqual(clashes, [],
    'this record has a lifecycle in the spine — spread softState(entity) instead of listing its states');
});
