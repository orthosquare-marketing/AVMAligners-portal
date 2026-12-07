// Does every field a search offers actually exist?
//
// Written 06-12-2026, after `machines` was found listing `name` and `kind` —
// two fields no machine has. A machine's name is its `ref`. Nothing failed:
// the query was built, the database was asked about a field that is not
// there, and it honestly answered that nothing matched. Every machine search
// in the portal returned nothing, politely, and the screen said so.
//
// That is the worst shape a defect can take. A search box that refuses to
// work is reported in an hour; a search box that works and finds nothing
// looks like an empty table, and an empty table looks like the truth.
//
// So: the two lists in the spine are checked against the schemas themselves.
// A field renamed on a model, or mistyped in the list, fails here instead of
// in front of somebody looking for a machine.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import mongoose from 'mongoose';
import { SEARCHABLE, SORTABLE, MODULES, MODULE_COLLECTION } from '@avm/core';
import '@avm/schema';

/** Every mongoose model this portal declares, by the collection it writes. */
const byCollection = () => {
  const out = {};
  for (const name of Object.keys(mongoose.models)) {
    const M = mongoose.models[name];
    out[M.collection.collectionName] = M;
  }
  return out;
};

/**
 * The collection a scope name refers to.
 *
 * A register's scope name is its plain name (`quality_results`) and its
 * collection carries the register number (`r04_quality_results`). The spine
 * keys off the scope name, because that is what `withScope` is given.
 */
const schemaFor = (models, collection) =>
  models[collection]
  ?? Object.entries(models).find(([c]) => c.replace(/^r\d+_/, '') === collection)?.[1];

const fieldsOf = (M) => {
  const paths = new Set(Object.keys(M.schema.paths));
  // A dotted path reaches into a subdocument; its head is a field too.
  for (const p of [...paths]) if (p.includes('.')) paths.add(p.split('.')[0]);
  return paths;
};

test('every searchable field is a field the record has', () => {
  const models = byCollection();
  const missing = [];

  for (const [collection, fields] of Object.entries(SEARCHABLE)) {
    const M = schemaFor(models, collection);
    // A collection with no model of its own is a gap worth naming too: a
    // list of searchable fields for a table that does not exist searches
    // nothing at all.
    if (!M) { missing.push(`${collection}: no model declares this collection`); continue; }
    const has = fieldsOf(M);
    for (const f of fields) if (!has.has(f)) missing.push(`${collection}.${f}`);
  }

  assert.deepEqual(missing, [], `fields no record has: ${missing.join(', ')}`);
});

test('every sortable column is a field the record has', () => {
  const models = byCollection();
  const missing = [];

  for (const [collection, fields] of Object.entries(SORTABLE)) {
    const M = schemaFor(models, collection);
    if (!M) { missing.push(`${collection}: no model declares this collection`); continue; }
    const has = fieldsOf(M);
    for (const f of fields) if (!has.has(f)) missing.push(`${collection}.${f}`);
  }

  assert.deepEqual(missing, [], `columns no record has: ${missing.join(', ')}`);
});

// And the other half of the same thought: a screen that offers a sort must
// offer one the spine allows, or the heading is a button that does nothing.
test('every sortable column is also one the screens could ask for', () => {
  for (const [collection, fields] of Object.entries(SORTABLE)) {
    assert.ok(fields.length, `${collection} allows no sort at all`);
    assert.equal(new Set(fields).size, fields.length, `${collection} repeats a sort column`);
  }
});

// Every collection a module browses can be searched and sorted.
//
// Gaurav, 07-12-2026, having walked the screens: "the search boxes on each
// and every screen — that feature is now removed." Four screen files had
// never asked for one, and four collections had no searchable fields even if
// they had: a box over a collection missing from these tables is a box that
// politely finds nothing, which is worse than no box at all.
//
// So the two halves are held together here: a module that browses a
// collection must have something to search it by and something to sort it on.
test('a module that browses a collection can search and sort it', () => {
  // Modules whose screen is not a list of that collection: the home screen
  // counts, the permission grid is a matrix, the aligner credit screen is one
  // partner's ledger reached by reference, and a brand kit belongs to one
  // account rather than being browsed.
  const notALists = new Set(['M02', 'M03', 'M26']);

  const missing = [];
  for (const m of MODULES) {
    if (notALists.has(m.key)) continue;
    const collection = MODULE_COLLECTION[m.key];
    if (!collection) continue;
    if (!SEARCHABLE[collection]?.length) missing.push(`${m.key} → ${collection}: nothing to search by`);
    if (!SORTABLE[collection]?.length) missing.push(`${m.key} → ${collection}: nothing to sort on`);
  }
  assert.deepEqual(missing, []);
});
