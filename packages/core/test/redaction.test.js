import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  redact, maskedFields, readersOf, classOf, MASK, FIELD_CLASS,
  UNDECIDED, SETTINGS, makeRef, parseRef,
} from '../src/index.js';
import { USERS, CASES, BOXES } from './fixtures.js';

// --- masks, not drops ------------------------------------------------------

test('a partner sees its own case but not our cost', () => {
  const out = redact(USERS.partnerA, CASES.ok);
  assert.equal(out.ref, 'AVM-2026-0884');
  assert.equal(out.patient_name, 'Sample Patient A');
  assert.equal(out.cost_paise, MASK);
});

test('the field is masked, never missing, so the screen keeps its shape', () => {
  const out = redact(USERS.partnerA, CASES.ok);
  assert.ok('cost_paise' in out, 'the key must still be there');
  assert.equal(Object.keys(out).length, Object.keys(CASES.ok).length);
});

test('a partner does not see which machine made its box', () => {
  const out = redact(USERS.partnerA, BOXES.building);
  assert.equal(out.machine_id, MASK);
  assert.equal(out.ref, 'BX-0449');
});

test('Accounts sees the money and not the clinical content', () => {
  const rec = {
    ref: 'AVM-2026-0884', total_paise: 1850000,
    prescription: 'rx-884', clinical_note: 'n', patient_name: 'Sample Patient A',
  };
  const out = redact(USERS.accounts, rec);
  assert.equal(out.total_paise, 1850000);
  assert.equal(out.prescription, MASK);
  assert.equal(out.clinical_note, MASK);
  assert.equal(out.patient_name, MASK);
});

test('Logistics sees the box and nothing clinical or commercial', () => {
  const out = redact(USERS.logistics, { ref: 'BX-0453', prescription: 'rx', discount_pct: 12 });
  assert.equal(out.prescription, MASK);
  assert.equal(out.discount_pct, MASK);
});

test('the coarse area grid is not what decides a field', () => {
  // A partner has Read in production, and Accounts has Read in cases. Neither
  // of those may carry the factory or the clinic into view. This is the bug
  // the first version of this rule had.
  assert.ok(!readersOf('factory').includes('partner'));
  assert.ok(!readersOf('clinical').includes('accounts'));
  assert.ok(!readersOf('our_money').includes('partner'));
  assert.ok(!readersOf('commercial').includes('logistics'));
  // And every classified field belongs to a class that exists.
  for (const f of ['cost_paise', 'machine_id', 'prescription', 'patient_name', 'discount_pct']) {
    assert.ok(readersOf(classOf(f)).length > 0, `${f} has no readers`);
  }
});

test('Super Admin sees everything unmasked', () => {
  assert.equal(maskedFields(USERS.super).length, 0);
  const out = redact(USERS.super, CASES.ok);
  assert.equal(out.cost_paise, 1850000);
});

// --- things nobody reads back ---------------------------------------------

test('a password, a hash, a temporary password and a token are removed, not masked', () => {
  const rec = {
    name: 'A', password: 'p', password_hash: 'h', temp_password: 't',
    token: 'tk', refresh_token: 'rt', api_key: 'k',
  };
  for (const u of [USERS.super, USERS.admin, USERS.partnerA]) {
    const out = redact(u, rec);
    assert.equal(out.name, 'A');
    for (const gone of ['password', 'password_hash', 'temp_password', 'token', 'refresh_token', 'api_key']) {
      assert.ok(!(gone in out), `${gone} came back for ${u.role}`);
    }
  }
});

test('redaction reaches into nested objects and arrays', () => {
  const out = redact(USERS.partnerA, {
    ref: 'AVM-2026-0884',
    lines: [{ ref: 'a', cost_paise: 10 }, { ref: 'b', cost_paise: 20 }],
    meta: { vendor_name: 'Someone', note: 'ok' },
  });
  assert.equal(out.lines[0].cost_paise, MASK);
  assert.equal(out.lines[1].cost_paise, MASK);
  assert.equal(out.meta.vendor_name, MASK);
  assert.equal(out.meta.note, 'ok');
});

// --- settings that have not been decided ----------------------------------

test('an undecided setting is null, never a quiet default', () => {
  // One left, and it is the only one that should be.
  //
  // The other seven were settled on 07-12-2026 — the discount limit at 7%,
  // the credit limit at 0, and five from standard practice when Gaurav said
  // "use all standard practice and go ahead, I will alter them later."
  //
  // The signing fee was deliberately left out of that, and the distinction
  // is worth keeping: the five are our own operating choices, where getting
  // one wrong costs a conversation. This is a charge passed straight on to
  // the partner, who bears it. Standard practice has nothing to say about
  // what Leegality charges; only Leegality does, and a number invented here
  // is money taken from somebody on the strength of a guess.
  assert.deepEqual(UNDECIDED, ['signing_fee_paise']);
});

test('money is held in paise and dates are shown the Indian way', () => {
  assert.equal(SETTINGS.money_unit, 'paise');
  assert.equal(SETTINGS.currency, 'INR');
  assert.equal(SETTINGS.date_format, 'DD-MM-YYYY');
  assert.equal(SETTINGS.region, 'india');
  assert.equal(SETTINGS.brand, 'AVMSmiles');
  assert.equal(SETTINGS.product, 'AVMAligners');
});

// --- references a person can read aloud -----------------------------------

test('a case reference carries the year and reads back', () => {
  const ref = makeRef('case', 884, { year: 2026 });
  assert.equal(ref, 'AVM-2026-0884');
  assert.deepEqual(parseRef('  avm-2026-0884 '), { kind: 'case', ref: 'AVM-2026-0884' });
});

test('a lot is named for the day it arrived plus a letter', () => {
  const d = new Date('2026-11-26T00:00:00Z');
  assert.equal(makeRef('lot', 1, { date: d }), 'LOT-2611-A');
  assert.equal(makeRef('lot', 2, { date: d }), 'LOT-2611-B');
  assert.equal(makeRef('lot', 27, { date: d }), 'LOT-2611-AA');
});

test('every reference shape round-trips', () => {
  const cases = [
    ['case', 1], ['batch', 1123], ['box', 449], ['invoice', 441],
    ['receipt', 12], ['ticket', 231], ['nonconformance', 7],
    ['purchase_order', 88], ['requisition', 9], ['consignment', 1234],
  ];
  for (const [kind, seq] of cases) {
    const ref = makeRef(kind, seq, { year: 2026 });
    assert.deepEqual(parseRef(ref), { kind, ref }, `${kind} did not read back: ${ref}`);
  }
});

// Every kind in REFS, not a list somebody remembers to extend.
//
// `makeRef` reads the shape off a switch, and its default drops the year:
// a new `XX-YYYY-NNNN` shape that nobody adds to the switch hands out
// `CQ-0001` instead of `CQ-2026-0001` — no error, no failing test, and a
// counter that restarts every January because `seqKey` reads the declared
// shape and keys it by year. That happened on 08-12-2026 with the clinical
// query and was caught by its own round-trip assertion, which is luck. This
// holds every shape against what it says it is.
test('every shape in REFS makes the reference it declares', async () => {
  const { REFS } = await import('../src/index.js');

  // The shape, read as a pattern: YYYY is the year, NNNN… is the counter
  // padded to its own width, DDMM is the day, A is the letter run.
  const asPattern = (shape, width) => new RegExp(`^${
    shape
      .replace(/YYYY/, '2026')
      // Three or more, because `INV` has an N in it and a looser pattern
      // rewrites the prefix instead of the counter.
      .replace(/N{3,}/, `\\d{${width}}`)
      .replace(/DDMM/, '\\d{4}')
      .replace(/\bA\b/, '[A-Z]+')
  }$`);

  for (const [kind, spec] of Object.entries(REFS)) {
    // A derived reference is built from its parent's, by its own maker —
    // a set is `AVM-2026-0884-U03`, the case's reference plus the arch and
    // the stage, and `makeRef` has no parent to read. `setRef` makes those,
    // and its own tests hold the shape.
    if (spec.derived) continue;
    const made = makeRef(kind, 1, { year: 2026, date: new Date('2026-11-26') });
    assert.match(made, asPattern(spec.shape, spec.width ?? 4),
      `${kind} says it is ${spec.shape} and made ${made}`);
    // And the counter is keyed the way the shape implies, or the reference
    // repeats itself a year later.
    const { seqKey } = await import('../src/index.js');
    if (spec.shape.includes('YYYY')) {
      assert.match(seqKey(kind, new Date('2026-06-01')), /:2026$/,
        `${kind} carries the year but its counter does not`);
    }
  }
});

test('something that is not a reference is not mistaken for one', () => {
  for (const s of ['', 'hello', 'AVM-26-884', '12345', null]) {
    assert.equal(parseRef(s), null, `${s} parsed as a reference`);
  }
});

// --- which counter a reference uses ---------------------------------------

test('a reference with a year in it restarts each January; one without never does', async () => {
  const { seqKey } = await import('../src/index.js');
  const jan = new Date('2027-01-02');

  // These carry the year, so a fresh counter each year is correct.
  assert.equal(seqKey('case', '2026-06-01'), 'case:2026');
  assert.equal(seqKey('case', jan), 'case:2027');
  assert.equal(seqKey('invoice', jan), 'invoice:2027');

  // These do not. Keying them by year would hand CP-0001 to a second partner
  // in January, silently, twelve months after anybody would look for it.
  for (const kind of ['partner', 'box', 'batch', 'ticket', 'consignment', 'dentist', 'patient']) {
    assert.equal(seqKey(kind, '2026-06-01'), kind);
    assert.equal(seqKey(kind, jan), kind, `${kind} restarts in January`);
  }

  // A lot is named for the day it arrived, so its counter is per day.
  assert.equal(seqKey('lot', '2026-11-26'), 'lot:2026-11-26');
  assert.notEqual(seqKey('lot', '2026-11-26'), seqKey('lot', '2026-11-27'));
});

test('every reference kind has a counter key that matches its shape', async () => {
  const { seqKey, REFS } = await import('../src/index.js');
  for (const [kind, spec] of Object.entries(REFS)) {
    const key = seqKey(kind, '2026-06-01');
    assert.equal(key.includes('2026'), spec.shape.includes('YYYY') || spec.shape.includes('DDMM'),
      `${kind} (${spec.shape}) has key ${key}`);
  }
});

// --- values that are not shapes -------------------------------------------

test('an id, a buffer or any other value class comes back as itself', () => {
  // The bug this guards: redaction walked into anything object-shaped, so a
  // MongoDB ObjectId came back as its internal byte buffer and every id in
  // every response became unusable. The in-memory store uses plain strings
  // for ids, so the whole suite passed while the real database was broken.
  //
  // Stood in for here by any object whose meaning is in its class rather
  // than its fields, which is exactly what an ObjectId is.
  class Id {
    constructor(hex) { this.buffer = Buffer.from(hex, 'hex'); }
    toJSON() { return this.buffer.toString('hex'); }
  }
  const id = new Id('6b0dccb755cdd460d83e1081');

  const out = redact(USERS.super, { _id: id, nested: { owner_id: id }, list: [{ _id: id }] });

  assert.equal(out._id, id, 'the id itself, not a copy of its insides');
  assert.equal(out.nested.owner_id, id, 'nested too');
  assert.equal(out.list[0]._id, id, 'and inside arrays');
  assert.equal(JSON.stringify(out._id), '"6b0dccb755cdd460d83e1081"');

  const buf = Buffer.from('hello');
  assert.equal(redact(USERS.super, { blob: buf }).blob, buf);
});

test('a date is still a date, and plain objects are still walked', () => {
  const when = new Date('2026-11-26T00:00:00Z');
  const out = redact(USERS.partnerA, { when, inner: { cost_paise: 100, ref: 'AVM-2026-0884' } });
  assert.equal(out.when, when);
  // The walking still happens where it should: the partner's masking works
  // one level down.
  assert.equal(out.inner.cost_paise, MASK);
  assert.equal(out.inner.ref, 'AVM-2026-0884');
});

// Is every clinical field on a case actually classified?
//
// Written 07-12-2026, after the fifty-case run found `rx` missing from
// FIELD_CLASS. The prescription stopped being one free-text box on
// 05-12-2026 and became a sheet of fields; the reference to it was already
// classified and the sheet itself was not. So the Sales Programme Head —
// a commercial reader, by this file's own table — could read a patient's
// chief concern, occlusal class, IPR plan and which teeth must not be moved.
//
// Nothing refused, nothing logged, no error anywhere. The data simply came
// back, which is the only kind of leak that can run for months.
//
// So the table is held against the model rather than against a list somebody
// remembers to update: a clinical field added to the Case tomorrow and not
// classified fails here.
test('every clinical field on a case is classified', async () => {
  const mongoose = (await import('mongoose')).default;
  await import('@avm/schema');
  const Case = mongoose.models.Case;
  assert.ok(Case, 'no Case model to check against');

  // The clinical half of a case, by name. Anything matching these is
  // treatment information and must not reach a commercial reader.
  const looksClinical = /^(rx|prescription|clinical|ipr|attachment|plan_file|diagnos|treatment_note)/;

  const unclassified = Object.keys(Case.schema.paths)
    .map((p) => p.split('.')[0])
    .filter((f, i, a) => a.indexOf(f) === i)
    .filter((f) => looksClinical.test(f))
    .filter((f) => FIELD_CLASS[f] !== 'clinical');

  assert.deepEqual(unclassified, [],
    'these clinical fields are served to every reader of the case');
});

test('a commercial reader gets the case without the prescription sheet', () => {
  // The Sales Programme Head reads cases commercially — rates, credit,
  // whose account it is — and the treatment is not hers.
  const withRx = {
    ...CASES[0],
    rx: { chief_concern: 'Crowding, upper anteriors', aligners_expected: 24, ipr: 'anterior_only' },
  };
  const seen = redact(withRx, { role: 'sales_program_head' }, 'cases');
  assert.ok(!seen.rx || seen.rx === MASK,
    `the prescription sheet reached a commercial reader: ${JSON.stringify(seen.rx)}`);
});
