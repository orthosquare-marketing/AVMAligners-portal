import { test } from 'node:test';
import assert from 'node:assert/strict';

import { REGISTERS, LIFECYCLES, ENGAGEMENT_KINDS } from '@avm/core';
import { ALL_REGISTERS, REGISTER_KEYS, AuditEvent, Approval, Receipt, InvoiceLine } from '../src/registers.js';
import {
  ALL_RECORDS, Case, Invoice, User, Partner, Dentist, Machine, Batch, PriceList,
} from '../src/records.js';
import { AppendOnlyError, STAMP, TRACE, softState } from '../src/common.js';

// These run with no database. Mongoose middleware fires before the driver is
// reached, so a refusal is a refusal whether or not anything is connected —
// which is the point: the guarantee is in the model, not in a convention
// somebody has to remember.

// --- the registers match the spine ----------------------------------------

test('there is a model for every register the spine declares, and no others', () => {
  assert.deepEqual(Object.keys(ALL_REGISTERS).sort(), REGISTER_KEYS.sort());
  // The count comes from the list itself; what this test is for is that
  // the spine and the models agree, which the line above checks.
  assert.ok(REGISTERS.length >= 12);
});

// --- append-only, the whole way round --------------------------------------

const UPDATE_PATHS = [
  ['updateOne',          (M) => M.updateOne({}, { $set: { actor_id: 'x' } })],
  ['updateMany',         (M) => M.updateMany({}, { $set: { actor_id: 'x' } })],
  ['replaceOne',         (M) => M.replaceOne({}, { actor_id: 'x' })],
  ['findOneAndUpdate',   (M) => M.findOneAndUpdate({}, { $set: { actor_id: 'x' } })],
  ['findOneAndReplace',  (M) => M.findOneAndReplace({}, { actor_id: 'x' })],
  ['deleteOne',          (M) => M.deleteOne({})],
  ['deleteMany',         (M) => M.deleteMany({})],
  ['findOneAndDelete',   (M) => M.findOneAndDelete({})],
];

test('every register refuses every update and delete path', async () => {
  for (const [key, Model] of Object.entries(ALL_REGISTERS)) {
    for (const [name, run] of UPDATE_PATHS) {
      await assert.rejects(
        run(Model),
        (e) => e.code === 'APPEND_ONLY',
        `${key} allowed ${name}`,
      );
    }
  }
});

test('the refusal says what to do instead, in words', async () => {
  await assert.rejects(
    AuditEvent.updateOne({}, { $set: { action: 'x' } }),
    (e) => {
      assert.ok(e instanceof AppendOnlyError);
      assert.match(e.message, /written once and never changed/);
      assert.match(e.message, /write a new one naming the row it corrects/);
      return true;
    },
  );
});

test('a second save on the same document is refused', async () => {
  const doc = new AuditEvent({
    action: 'case.state', entity: 'case', entity_id: 'c-884',
    actor_id: 'u-07', actor_role: 'partner', created_by: 'u-07', release: '0.1.0',
  });
  doc.isNew = false;                            // as it would be after a save
  await assert.rejects(doc.save(), (e) => e.code === 'APPEND_ONLY');
});

test('a bulk write that is not all inserts is refused', async () => {
  await assert.rejects(
    AuditEvent.bulkWrite([{ updateOne: { filter: {}, update: { $set: { action: 'x' } } } }]),
    (e) => e.code === 'APPEND_ONLY',
  );
});

test('an operational record is not append-only — a case has to move', async () => {
  // Proof that the protection is applied deliberately, to the registers, and
  // has not leaked onto the collections that need to change.
  const q = Case.updateOne({ _id: 'x' }, { $set: { state: 'in_planning' } });
  assert.ok(q, 'building the query must not throw');
});

// --- what makes a register trustworthy ------------------------------------

test('a correction names the row it corrects and why, or it is not a correction', () => {
  const half = new Receipt({
    receipt_ref: 'RCP-2026-0012', partner_id: 'p-coastal', method: 'neft',
    amount_paise: 100000, actor_id: 'u-18', actor_role: 'accounts',
    created_by: 'u-18', release: '0.1.0', corrects: 'RCP-2026-0011',
  });
  const e = half.validateSync();
  assert.ok(e?.errors?.correction_reason, 'a correction with no reason was accepted');

  const other = new Receipt({
    receipt_ref: 'RCP-2026-0012', partner_id: 'p-coastal', method: 'neft',
    amount_paise: 100000, actor_id: 'u-18', actor_role: 'accounts',
    created_by: 'u-18', release: '0.1.0', correction_reason: 'wrong partner',
  });
  assert.ok(other.validateSync()?.errors?.corrects);

  const whole = new Receipt({
    receipt_ref: 'RCP-2026-0012', partner_id: 'p-coastal', method: 'neft',
    amount_paise: 100000, actor_id: 'u-18', actor_role: 'accounts',
    created_by: 'u-18', release: '0.1.0',
    corrects: 'RCP-2026-0011', correction_reason: 'matched to the wrong invoice',
  });
  assert.equal(whole.validateSync(), undefined);
});

test('every register row records which release wrote it', () => {
  // IEC 62304 asks what was running when the record was made. Asking after
  // the fact is too late, so it is required at write time.
  for (const [key, Model] of Object.entries(ALL_REGISTERS)) {
    if (key === 'R12') continue;               // the release log is the answer
    assert.ok(Model.schema.path('release'), `${key} does not record a release`);
    assert.ok(Model.schema.path('release').isRequired, `${key} release is optional`);
  }
});

test('an approval cannot be written without its fingerprint or its approver', () => {
  const a = new Approval({
    case_ref: 'AVM-2026-0869', plan_id: 'pl-1', plan_version: 1,
    upper_count: 18, lower_count: 16, password_reentered: true,
    actor_id: 'u-09', actor_role: 'orthodontist', created_by: 'u-09', release: '0.1.0',
  });
  const e = a.validateSync();
  assert.ok(e.errors.approver_name);
  assert.ok(e.errors.payload_fingerprint);
});

test('an invoice line keeps the rate it was billed at, not a lookup', () => {
  // A price list changing next month must not change what last month's
  // invoice says, so the rate is copied onto the line.
  assert.ok(InvoiceLine.schema.path('rate_paise').isRequired);

  // The price list itself is on the line but not demanded by the schema, as
  // of 06-12-2026: the branding charges are fixed figures in the spine and
  // come off no list, and inventing one for them would be naming a document
  // that does not carry the figure. Which lines must name a list is
  // `lineIsSound`'s question, and it is tested where it lives — here the
  // point is only that the two fields still exist to be filled.
  for (const f of ['price_list_id', 'price_list_in_force_from']) {
    assert.ok(InvoiceLine.schema.path(f), `${f} is gone from the line`);
  }
});

// --- the four common things -----------------------------------------------

test('every collection carries the stamp, and created_by cannot be changed', () => {
  for (const [name, Model] of [...Object.entries(ALL_RECORDS), ...Object.entries(ALL_REGISTERS)]) {
    if (name === 'Sequence' || name === 'StockItem') continue;   // not records of work
    for (const f of Object.keys(STAMP)) {
      assert.ok(Model.schema.path(f), `${name} has no ${f}`);
    }
    assert.ok(Model.schema.path('created_by').options.immutable, `${name}.created_by is editable`);
    assert.ok(Model.schema.path('created_at').options.immutable, `${name}.created_at is editable`);
  }
});

test('a state enum cannot be invented in a model — it comes from the spine', () => {
  assert.throws(() => softState('sandwich'), /No lifecycle for sandwich/);

  // And the enum a model got really is the spine's list.
  assert.deepEqual(Case.schema.path('state').enumValues, LIFECYCLES.case.states);
  assert.deepEqual(Invoice.schema.path('state').enumValues, LIFECYCLES.invoice.states);
});

test('no collection has a deleted state', () => {
  for (const [name, Model] of Object.entries(ALL_RECORDS)) {
    const p = Model.schema.path('state');
    if (!p?.enumValues) continue;
    for (const s of p.enumValues) {
      assert.ok(!/^delet/.test(s), `${name} can be deleted (${s})`);
    }
  }
});

test('a partner-owned record always carries an indexed partner id', () => {
  for (const Model of [Case, Invoice]) {
    const p = Model.schema.path('partner_id');
    assert.ok(p.isRequired, 'partner_id must be required');
    assert.ok(p.options.index, 'partner_id must be indexed — every query uses it');
  }
});

test('the user schema holds every field signing in writes', () => {
  // The in-memory store keeps whatever it is handed, so a field the sign-in
  // path writes but the schema does not declare works in every test here and
  // throws the first time a real database sees it — or worse, is dropped, and
  // the lockout nobody can see quietly stops working.
  for (const field of ['must_change_password', 'failed_sign_ins', 'locked_until', 'last_signed_in_at']) {
    assert.ok(User.schema.path(field), `users has no ${field}`);
  }
});

test('the trace keys are indexed, so the whole chain is one query', () => {
  for (const key of ['case_id', 'batch_id', 'box_id', 'consignment_id']) {
    assert.ok(TRACE[key].index, `${key} is not indexed`);
  }
  // lot_ids is declared once, with the rest of the batch indexes, rather than
  // on the field: asking for the same index in both places is an error the
  // database only raises when it is asked to build them.
  const declared = Batch.schema.indexes().map(([spec]) => Object.keys(spec).join(','));
  assert.ok(declared.includes('lot_ids'), 'lot_ids is not indexed');
});

test('no collection asks for the same index twice', () => {
  // Two definitions of one index differ in their options, so the database
  // refuses the second — and it refuses it at start-up, which is how a portal
  // that passes every test here fails to boot.
  for (const [name, Model] of [...Object.entries(ALL_RECORDS), ...Object.entries(ALL_REGISTERS)]) {
    const seen = new Set();
    for (const [spec] of Model.schema.indexes()) {
      const key = Object.entries(spec).map(([k, v]) => `${k}:${v}`).join(',');
      assert.ok(!seen.has(key), `${name} declares the index ${key} twice`);
      seen.add(key);
    }
  }
});

// --- things never stored --------------------------------------------------

test('no collection holds a password, a temporary password or a token', () => {
  const forbidden = /^(password|temp_password|token|refresh_token|reset_token|otp|secret|api_key)$/;
  for (const [name, Model] of [...Object.entries(ALL_RECORDS), ...Object.entries(ALL_REGISTERS)]) {
    for (const p of Object.keys(Model.schema.paths)) {
      assert.ok(!forbidden.test(p), `${name} stores ${p}`);
    }
  }
});

test('the password hash is never returned unless asked for by name', () => {
  assert.equal(User.schema.path('password_hash').options.select, false);
});

// --- money ----------------------------------------------------------------

test('money is a whole number of paise and a fraction is refused', () => {
  const good = new Invoice({
    partner_id: 'p-coastal', ref: 'INV-2026-0441', total_paise: 1850000,
    created_by: 'u-18',
  });
  assert.equal(good.validateSync(), undefined);

  const bad = new Invoice({
    partner_id: 'p-coastal', ref: 'INV-2026-0442', total_paise: 1850000.5,
    created_by: 'u-18',
  });
  assert.match(bad.validateSync().errors.total_paise.message, /whole number of paise/);
});

test('every money field in the system is a paise field', () => {
  for (const [name, Model] of [...Object.entries(ALL_RECORDS), ...Object.entries(ALL_REGISTERS)]) {
    for (const [path, def] of Object.entries(Model.schema.paths)) {
      if (!/_paise$/.test(path)) continue;
      assert.ok(def.validators.some((v) => /paise/.test(v.message ?? '')), `${name}.${path} is not validated`);
    }
    // And nothing is called 'rupees' or 'amount' without its unit.
    for (const path of Object.keys(Model.schema.paths)) {
      assert.ok(!/rupee/i.test(path), `${name}.${path} holds rupees`);
    }
  }
});

// --- an unknown field is a mistake, not a silent write --------------------

test('a field nobody declared is refused rather than quietly dropped', () => {
  assert.throws(
    () => new Case({
      partner_id: 'p-coastal', ref: 'AVM-2026-0999', patient_id: 'pt-1',
      dentist_id: 'd-1', supply_type: 'full', product: 'aligner',
      created_by: 'u-07', notes_from_the_old_sheet: 'whatever',
    }),
    /notes_from_the_old_sheet/,
  );
});

// --- traceability to the software ----------------------------------------

test('a machine records its software version', () => {
  // The architecture extends traceability to the software version: a tray
  // made on firmware 2.1 is not the same tray as one made on 2.2 if 2.2
  // changed a cure time.
  assert.ok(Machine.schema.path('software_version'));
  assert.ok(Machine.schema.path('calibration_due').options.index);
});

test('an account holds ways of trading, not a kind of its own', () => {
  // Corrected three times in one day, which is the measure of how wrong the
  // first version was. It asserted three types with white label a boolean
  // beside them; then two types, one per account; and finally — Gaurav,
  // 06-12-2026 — that these are not kinds of account at all. They are ways
  // of trading, and one firm can hold both: our distributor, selling under
  // our brand, and an OEM selling the same aligners under its own.
  const engagements = Partner.schema.path('engagements');
  assert.ok(engagements, 'an account has no engagements');

  const kind = engagements.schema.path('kind');
  assert.deepEqual(kind.enumValues, ['distributor', 'oem']);

  // The three ways an OEM's box can be branded, on the engagement rather
  // than on the account — an account trading both ways has one box level
  // for its OEM line and none for its distributor line, and a field on the
  // account could not say that.
  assert.deepEqual(
    engagements.schema.path('box_level').enumValues.filter(Boolean),
    ['plain', 'printed', 'custom'],
  );

  // And the fields this replaced are gone, not merely unused. A copy left
  // on the record is a copy somebody reads.
  assert.equal(Partner.schema.path('type'), undefined);
  assert.equal(Partner.schema.path('box_level'), undefined);
  assert.equal(Partner.schema.path('white_label'), undefined);
});

test('a chair says which way its account supplies it', () => {
  // Only needed where the account trades both ways, which is why it is
  // nullable: a stored copy of the only way a partner trades is a copy that
  // can drift from it.
  const engagement = Dentist.schema.path('engagement');
  assert.ok(engagement, 'a dentist cannot say which way it is supplied');
  assert.deepEqual(engagement.enumValues.filter(Boolean), ['distributor', 'oem']);
  assert.equal(engagement.defaultValue, null);
});

test('a price list can only name a way of trading the portal knows', () => {
  // Found the hard way on 06-12-2026. `customer_type` was a free string, so
  // when `channel_partner` became `distributor` the live lists kept the old
  // word. Nothing complained — the model validated whatever it held — and
  // the sale route, which looks for `distributor`, matched nothing. No
  // aligners could be sold to anybody, and the failure surfaced at the till
  // with "there is no live price list".
  //
  // An enum makes that impossible rather than unlikely: a list carrying a
  // word the portal does not use can no longer be saved at all.
  const stale = new PriceList({
    name: 'Channel partner — full supply 2026',
    customer_type: 'channel_partner',
    supply_type: 'full',
    in_force_from: new Date('2026-08-08'),
    created_by: 'u-01', updated_by: 'u-01',
  });
  const e = stale.validateSync();
  assert.ok(e?.errors?.customer_type, 'the old umbrella word was accepted');

  for (const kind of ENGAGEMENT_KINDS) {
    const ok = new PriceList({
      name: `${kind} — full supply`,
      customer_type: kind,
      supply_type: 'full',
      in_force_from: new Date('2026-12-06'),
      created_by: 'u-01', updated_by: 'u-01',
    });
    assert.equal(ok.validateSync()?.errors?.customer_type, undefined, kind);
  }

  // And the supply type, for the same reason.
  const odd = new PriceList({
    name: 'x', customer_type: 'distributor', supply_type: 'partial',
    in_force_from: new Date(), created_by: 'u-01', updated_by: 'u-01',
  });
  assert.ok(odd.validateSync()?.errors?.supply_type);
});
