// What each seat is offered, judged from inside it.
//
// Written 07-12-2026, after walking every login from its own sign-in screen
// and reading the menu each one gets. Gaurav's instruction was to sit in a
// role before touching it — "before entering to any role you understand the
// mindset of that role, what you would be needing" — and then take away what
// belongs to somebody else.
//
// A dispatcher's menu held eleven screens and two of them were the job. A
// logistics login could open a machine's calibration record. Quality could
// browse the packed boxes. None of it was dangerous; all of it was somebody
// else's work in the way of their own, which is how a portal stops being
// used.
//
// These are written as "this is offered, that is not" pairs rather than a
// list of absences, because an empty menu would pass a test that only
// checks for absence — and a seat with nothing on it is the worse fault.

import test from 'node:test';
import assert from 'node:assert/strict';

import { portal, call } from './harness.js';

const menuOf = async (app, as) => (await call(app, 'GET', '/api/me', { as })).body.menu.map((m) => m.key);

test('a dispatcher gets boxes, consignments and the case they hang on — not the factory', async () => {
  const { app } = portal();
  const keys = await menuOf(app, 'dispatch');

  // The job: pack it, hand it over, and know which case it is for.
  for (const kept of ['M20', 'M21', 'M10']) {
    assert.ok(keys.includes(kept), `${kept} is not on the dispatcher's menu`);
  }
  // The factory's and the laboratory's, every one of which was there until
  // today: treatment plans, print orders, batches, machines, quality check,
  // non-conformance, controlled documents.
  for (const gone of ['M11', 'M13', 'M14', 'M15', 'M16', 'M17', 'M25']) {
    assert.ok(!keys.includes(gone), `${gone} is still offered to the dispatcher`);
  }
});

test('logistics gets the parcels and nothing clinical', async () => {
  const { app } = portal();
  const keys = await menuOf(app, 'logistics');

  for (const kept of ['M20', 'M21']) {
    assert.ok(keys.includes(kept), `${kept} is not on the logistics menu`);
  }
  for (const gone of ['M10', 'M11', 'M13', 'M14', 'M15']) {
    assert.ok(!keys.includes(gone), `${gone} is still offered to logistics`);
  }
});

test('quality judges what was made, and does not pack or ship it', async () => {
  const { app } = portal();
  const keys = await menuOf(app, 'quality');

  // A result is written against a batch, and a machine out of calibration is
  // the commonest reason a batch is refused — so those stay.
  for (const kept of ['M16', 'M17', 'M25', 'M14', 'M15']) {
    assert.ok(keys.includes(kept), `${kept} is not on the quality menu`);
  }
  for (const gone of ['M13', 'M20', 'M21']) {
    assert.ok(!keys.includes(gone), `${gone} is still offered to quality`);
  }
});

test('the accountant is offered the money and the account it hangs on', async () => {
  const { app } = portal();
  const keys = await menuOf(app, 'accounts');

  for (const kept of ['M05', 'M06', 'M22', 'M23', 'M26']) {
    assert.ok(keys.includes(kept), `${kept} is not on the accountant's menu`);
  }
  // The onboarding build is Sales', the sales head's and Admin's four steps,
  // with no accounts step in it; packing a box is Dispatch's.
  for (const gone of ['M08', 'M20']) {
    assert.ok(!keys.includes(gone), `${gone} is still offered to Accounts`);
  }
});

test('no seat is left with nothing to open', async () => {
  // The guard on the test above. Every one of these trims subtracts, and a
  // list that subtracted too much would pass every assertion of absence
  // while leaving somebody staring at a home screen with no way out of it.
  const { app } = portal();
  for (const who of ['dispatch', 'logistics', 'quality', 'accounts']) {
    const keys = await menuOf(app, who);
    // Two, not three: logistics hands parcels to a courier and chases them,
    // and boxes plus consignments is the whole of that. The number is a
    // floor against a list that subtracted everything, not a target.
    assert.ok(keys.length >= 2, `${who} has only ${keys.length} screen(s)`);
  }
});

// Does every route ask for the module its own screen is?
//
// Found 07-12-2026. The patients routes were guarded by `needsModule('M04')`
// — the *dentists* module — so the patients screen's routes were gated on a
// module about something else. It showed nothing at all while every role
// holding one held the other, and surfaced only when the dentists list was
// taken off the treating dentist's menu: a dentist could no longer admit a
// patient, which is the thing they are most for.
//
// The damage was worse than the bug. It made the menu change look wrong, so
// the menu change was reverted and a comment was written explaining why a
// dentist must keep a screen listing one record — themselves. A wrong guard
// that gets explained is harder to find than one that crashes.
test('a router asks for the module of the screen it serves', async () => {
  const { readFile, readdir } = await import('node:fs/promises');
  const { MODULE_COLLECTION } = await import('@avm/core');
  const dir = new URL('../src/routes/', import.meta.url);

  // Where one screen legitimately covers more than one collection, named
  // one by one so that a new mismatch is still a failure. An unexplained
  // exception list would make this test useless within a month.
  const FINE = new Set([
    // "Invoices and payments" is one screen over two collections.
    'money.js: needsModule(M22) guards payments, but M22 is invoices',
    // A statement is built by reading the invoices it summarises.
    'money.js: needsModule(M23) guards invoices, but M23 is invoice_lines',
    // A file hangs off a case and is authorised in that case's area, never
    // in an area of its own. CLAUDE.md says so in as many words.
    'files.js: needsModule(M10) guards files, but M10 is cases',
    // Singular in the module table, plural as a collection. Same thing.
    'credit.js: needsModule(M26) guards aligner_credits, but M26 is aligner_credit',
    // "Stock and material lots" is one screen over two collections, and
    // says so in its own name.
    'stock.js: needsModule(M18) guards stock_items, but M18 is material_lots',
    // A planner asking the dentist for a missing OPG or ceph. It is part of
    // the planning screen, which is M11, and it hangs off the case for its
    // scope — the same arrangement as a file, and for the same reason: the
    // thing has no area of its own and should not be given one.
    'record-requests.js: needsModule(M11) guards record_requests, but M11 is plans',
    // A planner asking the treating dentist a clinical question mid-plan —
    // "is IPR on the lower anteriors acceptable here?" — instead of guessing
    // or spending a round of planning to find out. Same arrangement as the
    // record request beside it: part of the planning screen, M11, scope
    // taken from the case, no area of its own.
    'clinical-queries.js: needsModule(M11) guards clinical_queries, but M11 is plans',
    // Set generation is the planner's page — M11 — and the record hangs off
    // the plan for its scope. The floor reads and closes it from its own
    // screens, which the lifecycle's `by` list allows without a second
    // module guard here.
    'set-generation.js: needsModule(M11) guards set_generations, but M11 is plans',
  ]);

  const wrong = [];
  for (const file of await readdir(dir)) {
    if (!file.endsWith('.js') || file === 'index.js') continue;
    const src = await readFile(new URL(file, dir), 'utf8');
    // Each `r.use(needsModule('Mxx'), withScope('things'))` says both which
    // module guards it and which collection it serves. They must agree.
    for (const m of src.matchAll(/needsModule\('(M\d+)'\),\s*withScope\('([a-z_]+)'\)/g)) {
      const [, mod, collection] = m;
      const serves = MODULE_COLLECTION[mod];
      if (serves && serves !== collection) {
        const said = `${file}: needsModule(${mod}) guards ${collection}, but ${mod} is ${serves}`;
        if (!FINE.has(said)) wrong.push(said);
      }
    }
  }
  assert.deepEqual(wrong, []);
});
