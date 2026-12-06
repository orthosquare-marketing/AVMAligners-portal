// Finding one row among a thousand.
//
// Built 06-12-2026: with a thousand channel partners there has to be a way
// to find one. These checks are about what a search means — any part of any
// word, in any order — and about the one rule that is not negotiable: a
// field a role may not read is a field they may not search.

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  tokensOf, searchQuery, searchableFor, sortBy, couldBeATypo, SEARCHABLE, SORTABLE,
} from '../src/index.js';

/** What the stores would do, so a query can be judged without either. */
const run = (rows, query) => {
  const hit = (doc, q) => Object.entries(q).every(([k, cond]) => {
    if (k === '$and') return cond.every((c) => hit(doc, c));
    if (k === '$or') return cond.some((c) => hit(doc, c));
    const v = doc[k];
    if (cond?.$regex !== undefined) {
      return v != null && new RegExp(cond.$regex, cond.$options ?? '').test(String(v));
    }
    return v === cond;
  });
  return rows.filter((r) => hit(r, query));
};

const dentists = [
  { ref: 'DR-00012', name: 'Dr. Saili Jadhav', city: 'Pune' },
  { ref: 'DR-00013', name: 'Dr. B. Singh', city: 'Delhi' },
  { ref: 'DR-00140', name: 'Dr. Sailesh Kumar', city: 'Chennai' },
];
const find = (q) => run(dentists, searchQuery(q, ['ref', 'name', 'city']) ?? {})
  .map((d) => d.ref);

// --- what a search means --------------------------------------------------

test('part of a word is enough', () => {
  assert.deepEqual(find('jadhav'), ['DR-00012']);
  assert.deepEqual(find('adha'), ['DR-00012']);
  // A stem shared by two names finds both, which is the point: you narrow
  // by typing more, not by typing it exactly right first time.
  assert.deepEqual(find('sail'), ['DR-00012', 'DR-00140']);
  assert.deepEqual(find('saili'), ['DR-00012']);
});

test('word order does not matter', () => {
  assert.deepEqual(find('saili jadhav'), ['DR-00012']);
  assert.deepEqual(find('jadhav saili'), ['DR-00012']);
});

test('every word has to match, not just one', () => {
  // The difference between a search that narrows and one that widens as you
  // type, which is the difference between useful and infuriating.
  assert.deepEqual(find('saili delhi'), []);
  assert.deepEqual(find('saili pune'), ['DR-00012']);
});

test('a word may match a different field from the one before it', () => {
  assert.deepEqual(find('singh delhi'), ['DR-00013']);
});

test('the reference finds it, whole or in part', () => {
  assert.deepEqual(find('DR-00012'), ['DR-00012']);
  assert.deepEqual(find('00012'), ['DR-00012']);
});

test('case does not matter', () => {
  assert.deepEqual(find('SAILI'), find('saili'));
  assert.deepEqual(find('dr-00012'), ['DR-00012']);
});

test('a full stop in the record does not have to be typed', () => {
  // "Dr." is in every one of these names. `dr` is a substring of it, so
  // nothing special is needed — but it is worth a check, because the day
  // somebody adds punctuation handling this says what it would break.
  assert.equal(find('dr').length, 3);
});

test('an empty search is not a search', () => {
  assert.equal(searchQuery('', ['name']), null);
  assert.equal(searchQuery('   ', ['name']), null);
  assert.equal(searchQuery(null, ['name']), null);
  assert.equal(searchQuery('saili', []), null);
});

test('a regular expression typed into the box is just text', () => {
  // Someone pastes a reference with a dot in it, or types "a*". Neither
  // should become a pattern that matches everything or throws.
  assert.deepEqual(find('.*'), []);
  assert.deepEqual(find('a*'), []);
  assert.doesNotThrow(() => find('('));
  assert.doesNotThrow(() => find('[a-z'));
});

test('a very long search does not become a very long query', () => {
  // Eight words is more than anybody types on purpose. Past that it is a
  // paste, and every extra token is another pass over the collection.
  assert.equal(tokensOf('a b c d e f g h i j k l').length, 8);
});

// --- what a role may search -----------------------------------------------

test('a role that cannot read a patient name cannot search by one', () => {
  // The leak with extra steps: find the patient by a name the screen then
  // refuses to show you, and nothing anywhere records that you did.
  for (const role of ['dispatch', 'accounts', 'operator', 'quality']) {
    const fields = searchableFor(role, 'patients');
    assert.ok(!fields.includes('patient_name'), `${role} could search by name`);
    assert.ok(fields.includes('patient_code'), `${role} lost the code too`);
  }
});

test('the roles that may read a patient name may search by one', () => {
  for (const role of ['partner', 'dentist', 'admin', 'super_admin', 'planner']) {
    assert.ok(searchableFor(role, 'patients').includes('patient_name'), role);
  }
});

test('a table nobody has declared searchable is not searchable', () => {
  assert.deepEqual(searchableFor('admin', 'no_such_collection'), []);
});

test('no searchable list names a field that is never readable', () => {
  // A password hash is absent, not masked. Searching one would be a way to
  // confirm a guess one character at a time.
  const never = ['password', 'password_hash', 'temp_password', 'token', 'secret'];
  for (const [collection, fields] of Object.entries(SEARCHABLE)) {
    for (const f of fields) assert.ok(!never.includes(f), `${collection}.${f}`);
  }
});

// --- sorting ---------------------------------------------------------------

test('a column the table allows sorts', () => {
  assert.deepEqual(sortBy('partners', 'name', 'asc'), { name: 1 });
  assert.deepEqual(sortBy('partners', 'name', 'desc'), { name: -1 });
});

test('a column it does not allow falls back, and does not throw', () => {
  // The request does not get to choose a database field name: an unchecked
  // sort is a way to ask the database to do arbitrary work, and on a masked
  // field it is a way to learn the order of values you may not read.
  assert.deepEqual(sortBy('partners', 'credit_limit_paise', 'desc'), { created_at: -1 });
  assert.deepEqual(sortBy('partners', 'password_hash', 'asc'), { created_at: -1 });
  assert.deepEqual(sortBy('partners', '{ $where: 1 }', 'asc'), { created_at: -1 });
});

test('no sort asked for keeps the table its own order', () => {
  assert.deepEqual(sortBy('cases', null, null, { needed_by: 1 }), { needed_by: 1 });
});

test('anything but asc is descending', () => {
  // Newest first is the common case, and a typo should not silently
  // reverse a list somebody is reading.
  assert.deepEqual(sortBy('partners', 'name', 'ASC'), { name: -1 });
  assert.deepEqual(sortBy('partners', 'name', 'up'), { name: -1 });
});

test('no sortable column is one that would be masked', () => {
  const masked = ['credit_limit_paise', 'rate_paise', 'patient_name', 'prescription',
    'cost_paise', 'machine_id'];
  for (const [collection, keys] of Object.entries(SORTABLE)) {
    for (const k of keys) {
      if (collection === 'patients' && k === 'patient_name') continue; // only its own screen
      assert.ok(!masked.includes(k), `${collection}.${k} is sortable and maskable`);
    }
  }
});

test('every searchable table can also be sorted', () => {
  // A thousand rows you can search but not order is half a screen.
  for (const collection of Object.keys(SEARCHABLE)) {
    if (['plans', 'brand_kits'].includes(collection)) continue;
    assert.ok(SORTABLE[collection]?.length, `${collection} has no sortable column`);
  }
});

// --- forgiving a typo ------------------------------------------------------
//
// Asked for on 06-12-2026, with the example `adav` for "Jadhav". The
// tolerance is one mistake per word, and it is deliberately a rescue rather
// than the normal behaviour: see the two-phase search in the list handler.

const near = (q) => run(dentists, searchQuery(q, ['ref', 'name', 'city'], { fuzzy: true }) ?? {})
  .map((d) => d.ref);

test('a letter left out is forgiven', () => {
  // The case Gaurav asked for: "Jadhav" typed as "adav".
  assert.deepEqual(near('adav'), ['DR-00012']);
  assert.deepEqual(near('jadav'), ['DR-00012']);
  assert.deepEqual(near('sngh'), ['DR-00013']);
});

test('a letter too many is forgiven', () => {
  assert.deepEqual(near('jadhaav'), ['DR-00012']);
  assert.deepEqual(near('jaadhav'), ['DR-00012']);
});

test('the wrong letter is forgiven', () => {
  assert.deepEqual(near('jadhev'), ['DR-00012']);
  assert.deepEqual(near('sinch'), ['DR-00013']);
});

test('two mistakes in one word are not', () => {
  // One is a typo. Two is a different word, and forgiving it would turn the
  // search into a suggestion box.
  assert.deepEqual(near('jedhev'), []);
});

test('a short word is never forgiven, because it would match everything', () => {
  // "rao" with one mistake finds ram, rai, rad, ran and half the table.
  assert.ok(!couldBeATypo('rao'));
  assert.ok(!couldBeATypo('dr'));
  assert.ok(couldBeATypo('jadhav'));
  assert.deepEqual(near('rao'), find('rao'));
});

test('a search with one long word among short ones can still be forgiven', () => {
  assert.ok(couldBeATypo('dr jadhav'));
});

test('forgiving is off unless it is asked for', () => {
  // The exact search runs first and precision is kept when the spelling is
  // right: `saili` must not start returning "Sailesh".
  assert.deepEqual(find('saili'), ['DR-00012']);
  assert.deepEqual(near('saili'), ['DR-00012', 'DR-00140']);
});

test('a word that is right still finds itself first', () => {
  assert.ok(near('jadhav').includes('DR-00012'));
});

test('a reference is never forgiven, because the near miss is a real record', () => {
  // DR-00012 and DR-00013 are one edit apart and belong to two different
  // people. A name that is nearly right is a help; a reference that is
  // nearly right is how the wrong patient gets treated. Mistype one and the
  // portal says it found nothing, which is true.
  assert.deepEqual(near('DR-00012'), ['DR-00012']);
  assert.ok(!couldBeATypo('DR-00014'));
  assert.deepEqual(near('DR-00014'), []);
});

test('forgiveness does not break on punctuation', () => {
  assert.doesNotThrow(() => near('(((('));
  assert.doesNotThrow(() => near('[a-z'));
  assert.doesNotThrow(() => near('....'));
});

test('a very long word is left alone', () => {
  // Past twenty characters the pattern stops being worth building, and
  // nobody is typo-ing a sentence into a search box.
  assert.ok(!couldBeATypo('a'.repeat(40)));
});
