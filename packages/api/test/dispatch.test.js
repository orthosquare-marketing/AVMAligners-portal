import { test } from 'node:test';
import assert from 'node:assert/strict';

import { portal, call, upload, SEED } from './harness.js';

// A real photograph, uploaded against the box, because the pack photograph
// is now a file and not a note saying one was taken.
const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(1024, 0x7a)]);

async function packWithPhoto(app, box, extra = {}) {
  const photo = await upload(app, `/api/files?kind=pack_photo&of=${box.body._id}`, {
    as: 'dispatch', bytes: jpeg, filename: 'packed.jpg', contentType: 'image/jpeg',
  });
  if (photo.status !== 201) throw new Error(`photo: ${JSON.stringify(photo.body)}`);
  return call(app, 'POST', `/api/boxes/${box.body.ref}/pack`, {
    as: 'dispatch', body: { pack_photo: photo.body._id, ...extra },
  });
}

const DISPATCH_SEED = {
    ...SEED,
    quality_results: [
      { _id: 'q-1', set_id: 'S-1', result: 'pass', case_id: 'c-869', batch_id: 'bt-1',
        at: new Date(), actor_id: 'u-15', actor_role: 'quality', created_by: 'u-15', release: 't' },
      { _id: 'q-2', set_id: 'S-2', result: 'pass', case_id: 'c-869', batch_id: 'bt-1',
        at: new Date(), actor_id: 'u-15', actor_role: 'quality', created_by: 'u-15', release: 't' },
      // The case with a reject still in it.
      { _id: 'q-3', set_id: 'S-9', result: 'reject', defect: 'sharp edge',
        case_id: 'c-884', batch_id: 'bt-2',
        at: new Date(), actor_id: 'u-15', actor_role: 'quality', created_by: 'u-15', release: 't' },
    ],
    documents: [
      { _id: 'd-v2', number: 'WI-014', title: 'Trimming', version: '2', state: 'live',
        station: 'trim-1', approved_by: 'u-13', training_records: [],
        created_at: new Date('2026-06-01'), created_by: 'u-13' },
      { _id: 'd-v3', number: 'WI-014', title: 'Trimming', version: '3', state: 'draft',
        station: 'trim-1', training_records: [],
        created_at: new Date('2026-11-20'), created_by: 'u-13' },
    ],
};

const seed = () => portal({ outOfPhase: [], seed: DISPATCH_SEED });

const makeBox = (app, caseId = 'c-869') => call(app, 'POST', '/api/boxes', {
  as: 'dispatch',
  body: { case_id: caseId, set_from: 1, set_to: 18, packaging_type: 'standard' },
});

// --- boxes ----------------------------------------------------------------

test('a box is not closed without a photograph of what went into it', async () => {
  const { app } = seed();
  const box = await makeBox(app);
  assert.equal(box.status, 201);
  assert.equal(box.body.state, 'building');

  const r = await call(app, 'POST', `/api/boxes/${box.body.ref}/state`, {
    as: 'dispatch', body: { to: 'closed' },
  });
  assert.equal(r.status, 409);
  assert.match(r.body.error, /photograph of what went into it/);
});

test('a box with a failed set is not closed, and the count is named', async () => {
  const { app } = seed();
  const box = await makeBox(app, 'c-884');
  await packWithPhoto(app, box, { weight_grams: 240 });
  const r = await call(app, 'POST', `/api/boxes/${box.body.ref}/state`, {
    as: 'dispatch', body: { to: 'closed' },
  });
  assert.equal(r.status, 409);
  assert.match(r.body.error, /1 set did not pass quality/);
});

test('a packed box whose sets all passed is closed', async () => {
  const { app } = seed();
  const box = await makeBox(app);
  await packWithPhoto(app, box, { weight_grams: 240 });
  const r = await call(app, 'POST', `/api/boxes/${box.body.ref}/state`, {
    as: 'dispatch', body: { to: 'closed' },
  });
  assert.equal(r.status, 200);
  assert.equal(r.body.state, 'closed');
});

test('a closed box is not repacked', async () => {
  const { app } = seed();
  const box = await makeBox(app);
  await packWithPhoto(app, box);
  await call(app, 'POST', `/api/boxes/${box.body.ref}/state`, { as: 'dispatch', body: { to: 'closed' } });
  const r = await packWithPhoto(app, box);
  assert.equal(r.status, 409);
});

test('a partner sees its own boxes and no other', async () => {
  const { app } = seed();
  await makeBox(app);
  const mine = await call(app, 'GET', '/api/boxes', { as: 'partnerA' });
  assert.equal(mine.status, 200);
  for (const b of mine.body.rows) assert.equal(b.partner_id, 'p-coastal');

  const theirs = await call(app, 'GET', '/api/boxes', { as: 'partnerB' });
  assert.equal(theirs.body.rows.length, 0);
});

// --- hand-over ------------------------------------------------------------

async function closedBox(app) {
  const box = await makeBox(app);
  await packWithPhoto(app, box, { weight_grams: 240 });
  await call(app, 'POST', `/api/boxes/${box.body.ref}/state`, { as: 'dispatch', body: { to: 'closed' } });
  return box.body.ref;
}

test('only a closed box is handed over, and the hand-over is recorded', async () => {
  const { app, store } = seed();

  const open = await makeBox(app);
  const early = await call(app, 'POST', '/api/consignments', {
    as: 'dispatch',
    body: { box_ref: open.body.ref, courier: 'Bluedart', waybill: 'BD00001' },
  });
  assert.equal(early.status, 409);
  assert.match(early.body.error, /Only a closed box/);

  const ref = await closedBox(app);
  const r = await call(app, 'POST', '/api/consignments', {
    as: 'dispatch',
    body: { box_ref: ref, courier: 'Bluedart', waybill: 'BD00002', received_by: 'R. Kumar' },
  });
  assert.equal(r.status, 201);
  assert.match(r.body.ref, /^CN-\d{6}$/);

  const handover = store._data.hand_overs.at(-1);
  assert.equal(handover.box_ref, ref);
  assert.equal(handover.waybill, 'BD00002');
  assert.equal(handover.received_by, 'R. Kumar');
  // R07 records the photograph the box was closed with, and it now points at
  // real bytes rather than at whatever word somebody typed.
  assert.match(handover.pack_photo, /^[0-9a-f-]{36}$/);
  assert.equal(store._data.boxes.find((b) => b.ref === ref).state, 'handed_over');
});

test('the same waybill cannot be on two consignments', async () => {
  const { app } = seed();
  const a = await closedBox(app);
  const b = await closedBox(app);
  await call(app, 'POST', '/api/consignments', {
    as: 'dispatch', body: { box_ref: a, courier: 'Bluedart', waybill: 'BD00003' },
  });
  const clash = await call(app, 'POST', '/api/consignments', {
    as: 'dispatch', body: { box_ref: b, courier: 'Bluedart', waybill: 'BD00003' },
  });
  assert.equal(clash.status, 409);
  assert.match(clash.body.error, /already on another consignment/);
});

// --- tracking -------------------------------------------------------------

test('courier scans are appended, and the latest does not erase the last', async () => {
  const { app, store } = seed();
  const ref = await closedBox(app);
  const cn = await call(app, 'POST', '/api/consignments', {
    as: 'dispatch', body: { box_ref: ref, courier: 'Bluedart', waybill: 'BD00004' },
  });

  for (const [status, at] of [['picked up', '2026-11-28'], ['in transit', '2026-11-29'], ['out for delivery', '2026-11-30']]) {
    const r = await call(app, 'POST', `/api/consignments/${cn.body.ref}/event`, {
      as: 'logistics', body: { status, location: 'Chennai', courier_at: at },
    });
    assert.equal(r.status, 201);
  }
  assert.equal(store._data.tracking_events.length, 3);

  const read = await call(app, 'GET', `/api/consignments/${cn.body.ref}`, { as: 'logistics' });
  assert.equal(read.body.events.length, 3);
  assert.equal(read.body.events[0].status, 'picked up');
});

test('a status word is not proof — the proof of delivery is', async () => {
  const { app, store } = seed();
  const ref = await closedBox(app);
  const cn = await call(app, 'POST', '/api/consignments', {
    as: 'dispatch', body: { box_ref: ref, courier: 'Bluedart', waybill: 'BD00005' },
  });

  // A courier saying "delivered" is not the same as evidence of it.
  await call(app, 'POST', `/api/consignments/${cn.body.ref}/event`, {
    as: 'logistics', body: { status: 'delivered', courier_at: '2026-11-30' },
  });
  assert.equal(store._data.consignments.find((c) => c.ref === cn.body.ref).delivered_at, null);

  await call(app, 'POST', `/api/consignments/${cn.body.ref}/event`, {
    as: 'logistics',
    body: { status: 'delivered', courier_at: '2026-11-30', proof_of_delivery: 'sig-9912' },
  });
  const row = store._data.consignments.find((c) => c.ref === cn.body.ref);
  assert.ok(row.delivered_at);
  assert.equal(row.proof_of_delivery, 'sig-9912');
});

test('a claim inside the window is recorded, and one past it is refused', async () => {
  // Rewritten 07-12-2026, when the claim window was set to 30 days from
  // standard practice. Until then it was null and this test asserted the
  // honest shrug the portal gave instead: recorded, with a note saying the
  // window had not been decided.
  //
  // The figure matters in one direction only — it is the date after which a
  // loss cannot be recovered from the courier — so the useful half of this
  // test is the second one.
  const { app, store } = seed();
  const ref = await closedBox(app);
  const cn = await call(app, 'POST', '/api/consignments', {
    as: 'dispatch', body: { box_ref: ref, courier: 'Bluedart', waybill: 'BD00006' },
  });

  const r = await call(app, 'POST', `/api/consignments/${cn.body.ref}/claim`, {
    as: 'logistics', body: { claim_ref: 'CLM-771', reason: 'box arrived crushed, two trays unusable' },
  });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.claim_ref, 'CLM-771');
  assert.ok(!r.body.note, 'the window is decided now, so there is nothing to apologise for');

  // Handed over two months ago: too late, and the refusal says by how much
  // rather than only saying no.
  const row = store._data.consignments.find((c) => c.ref === cn.body.ref);
  row.picked_up_at = new Date(Date.now() - 60 * 86400000);
  const late = await call(app, 'POST', `/api/consignments/${cn.body.ref}/claim`, {
    as: 'logistics', body: { claim_ref: 'CLM-772', reason: 'only noticed now' },
  });
  assert.equal(late.status, 409, JSON.stringify(late.body));
  assert.match(late.body.error, /30 days/);
  assert.match(late.body.error, /60 days ago/);
});

// --- tickets --------------------------------------------------------------

test('a partner raises a ticket and it carries their partner', async () => {
  const { app } = seed();
  const r = await call(app, 'POST', '/api/tickets', {
    as: 'partnerA',
    body: { type: 'product', subject: 'Sharp edges on the last box', body: 'Three trays, distal of 16.' },
  });
  assert.equal(r.status, 201);
  assert.match(r.body.ref, /^TKT-\d{5}$/);
  assert.equal(r.body.partner_id, 'p-coastal');
  assert.equal(r.body.state, 'open');
});

test('a staff ticket carries no partner, so the two lists stay apart', async () => {
  const { app } = seed();
  const staff = await call(app, 'POST', '/api/tickets', {
    as: 'support', body: { type: 'building', subject: 'Air conditioning out in trimming' },
  });
  assert.equal(staff.body.partner_id, null);

  const partnerSees = await call(app, 'GET', '/api/tickets', { as: 'partnerA' });
  assert.ok(!partnerSees.body.rows.some((t) => t.ref === staff.body.ref));
});

test('a ticket is not resolved without saying what was done', async () => {
  const { app } = seed();
  const t = await call(app, 'POST', '/api/tickets', {
    as: 'partnerA', body: { type: 'product', subject: 'Sharp edges on the last box' },
  });
  await call(app, 'POST', `/api/tickets/${t.body.ref}/state`, { as: 'support', body: { to: 'acknowledged' } });

  const bare = await call(app, 'POST', `/api/tickets/${t.body.ref}/state`, {
    as: 'support', body: { to: 'resolved' },
  });
  assert.equal(bare.status, 400);
  assert.match(bare.body.error, /without saying what was done/);

  const done = await call(app, 'POST', `/api/tickets/${t.body.ref}/state`, {
    as: 'support',
    body: { to: 'resolved', resolution: 'blade changed on Trimmer 1, replacement trays sent' },
  });
  assert.equal(done.status, 200);
});

test('a partner may reopen but may not close', async () => {
  const { app } = seed();
  const t = await call(app, 'POST', '/api/tickets', {
    as: 'partnerA', body: { type: 'product', subject: 'Sharp edges on the last box' },
  });
  const close = await call(app, 'POST', `/api/tickets/${t.body.ref}/state`, {
    as: 'partnerA', body: { to: 'acknowledged' },
  });
  assert.equal(close.status, 403);
});

// --- controlled documents -------------------------------------------------

test('issuing a version withdraws the one it replaces, and both are recorded', async () => {
  const { app, store } = seed();
  const r = await call(app, 'POST', '/api/documents/WI-014/3/issue', {
    as: 'quality', body: { station: 'trim-1' },
  });
  assert.equal(r.status, 200);
  assert.equal(r.body.state, 'live');
  assert.equal(r.body.withdrew, '2');

  // Two rows in R11, in that order. "We replaced it" is not the same claim
  // as "the old one was withdrawn on this date".
  const issues = store._data.document_issues;
  assert.equal(issues.length, 2);
  assert.equal(issues[0].action, 'withdrawn');
  assert.equal(issues[0].version, '2');
  assert.equal(issues[1].action, 'reissued');
  assert.equal(issues[1].version, '3');
  assert.equal(issues[1].supersedes_version, '2');

  // And version 2 is no longer live.
  assert.equal(store._data.documents.find((d) => d._id === 'd-v2').state, 'superseded');
});

test('a withdrawn document is never issued again', async () => {
  const { app, store } = seed();
  store._data.documents.find((d) => d._id === 'd-v2').state = 'withdrawn';
  const r = await call(app, 'POST', '/api/documents/WI-014/2/issue', { as: 'quality', body: {} });
  assert.equal(r.status, 409);
  assert.match(r.body.error, /never issued again. Raise a new version/);
});

test('the same number and version cannot exist twice', async () => {
  const { app } = seed();
  const r = await call(app, 'POST', '/api/documents', {
    as: 'quality', body: { number: 'WI-014', title: 'Trimming', version: '3' },
  });
  assert.equal(r.status, 409);
  assert.match(r.body.error, /already exists/);
});

test('what was live on a given day is answerable from the register', async () => {
  const { app } = seed();
  await call(app, 'POST', '/api/documents/WI-014/3/issue', { as: 'quality', body: { station: 'trim-1' } });

  const { status, body } = await call(app, 'GET', '/api/documents/WI-014/history', { as: 'quality' });
  assert.equal(status, 200);
  assert.equal(body.answered_from, 'registers');
  assert.equal(body.issues.length, 2);
  assert.equal(body.issues.at(-1).version, '3');
});

test('training records are kept against the version', async () => {
  const { app, store } = seed();
  await call(app, 'POST', '/api/documents/WI-014/3/trained', {
    as: 'quality', body: { user_id: 'u-14', on: '2026-11-21' },
  });
  const doc = store._data.documents.find((d) => d._id === 'd-v3');
  assert.equal(doc.training_records.length, 1);
  assert.equal(doc.training_records[0].user_id, 'u-14');
  assert.equal(doc.training_records[0].recorded_by, 'u-15');
});

// --- what the box costs them ----------------------------------------------
//
// Added 06-12-2026 with Gaurav's figure: ₹100 on every custom-branded box.
// Billed at hand-over, because that is the first moment the box has
// certainly gone — a box closed and then unpacked has cost us the print run,
// but billing for a box that never left is a line a partner telephones about
// and rightly.
//
// The harness carries no partner rows of its own, so these bring their own:
// the charge is a question about the account and the chair, and neither can
// be asked of a portal with no accounts in it.

const withAccounts = (engagements) => portal({
  outOfPhase: [],
  seed: {
    ...DISPATCH_SEED,
    partners: [
      { _id: 'p-coastal', ref: 'CP-0001', name: 'Coastal Dental Supplies',
        engagements, territory: 'South', city: 'Chennai', state: 'live',
        created_at: new Date('2026-11-01'), created_by: 'u-05' },
    ],
    // An approved kit, because a printed or custom box is refused without
    // one long before anybody bills for it. Writing these tests found that
    // guard the hard way: the box simply would not be made.
    brand_kits: [
      { _id: 'bk-1', partner_id: 'p-coastal', version: 1, state: 'approved',
        brand_name: 'Coastal Clear', support_contact: '+91 90000 11111',
        text_lines: ['Chennai'], approver_name: 'Ms. Coastal Owner',
        approved_at: new Date('2026-11-10'), approved_by: 'u-02',
        rights_declared_at: new Date('2026-11-01'),
        created_at: new Date('2026-11-01'), created_by: 'u-07' },
    ],
  },
});

const boxLines = (store) => (store._data.invoice_lines ?? [])
  .filter((l) => l.product === 'brand_box');

async function handOver(app) {
  const ref = await closedBox(app);
  const r = await call(app, 'POST', '/api/consignments', {
    as: 'dispatch',
    body: { box_ref: ref, courier: 'Bluedart', waybill: `BD${Date.now() % 100000}` },
  });
  return { ref, status: r.status, body: r.body };
}

test('a custom-branded box is charged at hand-over', async () => {
  const { app, store } = withAccounts([{ kind: 'oem', box_level: 'custom' }]);
  const out = await handOver(app);
  assert.equal(out.status, 201, JSON.stringify(out.body));

  const lines = boxLines(store);
  assert.equal(lines.length, 1, 'one box, one charge');
  assert.equal(lines[0].amount_paise, 10000, '₹100');
  assert.equal(lines[0].partner_id, 'p-coastal');
  // It names the case, so a partner asking what the ₹100 is for is answered
  // by the bill rather than by a telephone call to us.
  assert.equal(lines[0].case_ref, 'AVM-2026-0869');

  const invoice = (store._data.invoices ?? []).find((i) => i.ref === lines[0].invoice_ref);
  assert.equal(invoice.total_paise, 11800, '₹100 plus 18%');
});

test('a distributor box carries our brand and no charge', async () => {
  const { app, store } = withAccounts([{ kind: 'distributor' }]);
  const out = await handOver(app);
  assert.equal(out.status, 201, JSON.stringify(out.body));
  assert.equal(boxLines(store).length, 0);
});

test('a plain white box is not charged either', async () => {
  // Of the three ways it was the third Gaurav put a price on. A plain box
  // carries nothing of theirs, so there is nothing to charge for.
  const { app, store } = withAccounts([{ kind: 'oem', box_level: 'plain' }]);
  const out = await handOver(app);
  assert.equal(out.status, 201, JSON.stringify(out.body));
  assert.equal(boxLines(store).length, 0);
});

test('a box still goes out when its charge cannot be raised', async () => {
  // The box has left the building. A billing failure must not turn that into
  // an error the dispatcher retries, because retrying a hand-over is how a
  // second consignment gets created for one box.
  const { app, store } = withAccounts([{ kind: 'oem', box_level: 'custom' }]);
  const realInsert = store.insert.bind(store);
  store.insert = async (collection, row) => {
    if (collection === 'invoices') throw new Error('the ledger is unreachable');
    return realInsert(collection, row);
  };

  const out = await handOver(app);
  assert.equal(out.status, 201, 'the hand-over still succeeded');
  assert.equal(store._data.boxes.find((b) => b.ref === out.ref).state, 'handed_over');
  store.insert = realInsert;

  // And it is said out loud rather than swallowed, so somebody can find the
  // charge that was missed.
  const said = (store._data.audit_events ?? []).some((a) => a.action === 'invoice.failed');
  assert.ok(said, 'the failure left no trace');
});

test('a part dispatch is charged per box, not per case', async () => {
  // Gaurav, 06-12-2026, asked directly: "if they are making a part dispatch
  // order also, in that scenario also we'll be charging 100 rupees per
  // aligner box." So a case sent in three shipments is three charges.
  //
  // It already works that way, because the charge hangs off the box's
  // hand-over rather than off the case — but a requirement somebody stated
  // out loud deserves a check that would fail if the charge ever moved onto
  // the case.
  const { app, store } = withAccounts([{ kind: 'oem', box_level: 'custom' }]);

  for (const [from, to] of [[1, 6], [7, 12], [13, 18]]) {
    const box = await call(app, 'POST', '/api/boxes', {
      as: 'dispatch',
      body: { case_id: 'c-869', set_from: from, set_to: to, packaging_type: 'standard' },
    });
    assert.equal(box.status, 201, JSON.stringify(box.body));
    await packWithPhoto(app, box, { weight_grams: 120 });
    await call(app, 'POST', `/api/boxes/${box.body.ref}/state`, {
      as: 'dispatch', body: { to: 'closed' },
    });
    const sent = await call(app, 'POST', '/api/consignments', {
      as: 'dispatch',
      body: { box_ref: box.body.ref, courier: 'Bluedart', waybill: `BD9000${from}` },
    });
    assert.equal(sent.status, 201, JSON.stringify(sent.body));
  }

  const lines = boxLines(store);
  assert.equal(lines.length, 3, 'three part shipments, three charges');
  assert.equal(lines.reduce((sum, l) => sum + l.amount_paise, 0), 30000, '₹300 in all');
  // All three against the one case, so the bill reads as what it is.
  assert.ok(lines.every((l) => l.case_ref === 'AVM-2026-0869'));
});

// --- freight ---------------------------------------------------------------
//
// Gaurav, 06-12-2026: we bear the courier cost on a consignment of ₹5,000 or
// more; below that the partner pays "actual courier cost". The actual cost
// arrives on the courier's bill days after the parcel does, so it is recorded
// and charged on then — never estimated at hand-over.
//
// The box in these tests holds sets 1–18 of case AVM-2026-0869, both arches,
// which is the aligners drawn against that case in the seed's credit rows.

/** The account the seeded case belongs to. */
const COASTAL = {
  _id: 'p-coastal', ref: 'CP-0001', name: 'Coastal Dental Supplies',
  engagements: [{ kind: 'distributor' }], supply_type_default: 'full',
  territory: 'south', city: 'Chennai', state: 'live', credit_limit_paise: 0,
  created_at: new Date('2026-11-10'), created_by: 'u-06', owner_id: 'u-06',
};

/** Credit rows: a block bought at a rate, and sets drawn against this case. */
const creditRows = (rate, drawn) => [
  { _id: 'ac-buy', at: new Date('2026-11-20'), credit_ref: 'AC-2026-00001',
    partner_id: 'p-coastal', kind: 'purchased', aligners: 500, rate_paise: rate,
    invoice_ref: 'INV-2026-0438', case_ref: null, arch: null,
    set_from: null, set_to: null, reason: null,
    actor_id: 'u-18', actor_role: 'accounts', created_by: 'u-18', release: 't' },
  { _id: 'ac-use', at: new Date('2026-12-01'), credit_ref: 'AC-2026-00002',
    partner_id: 'p-coastal', kind: 'consumed', aligners: drawn, rate_paise: null,
    invoice_ref: null, case_ref: 'AVM-2026-0869', arch: 'both',
    set_from: 1, set_to: drawn / 2, reason: null,
    actor_id: 'u-07', actor_role: 'partner', created_by: 'u-07', release: 't' },
];

/** Hand over a closed box on a named waybill, and return the consignment. */
const shipOn = async (app, waybill) => {
  const ref = await closedBox(app);
  return call(app, 'POST', '/api/consignments', {
    as: 'dispatch', body: { box_ref: ref, courier: 'Bluedart', waybill },
  });
};

test('a consignment worth ₹5,000 or more is ours to pay', async () => {
  // 36 aligners at ₹700 is ₹25,200.
  const { app } = portal({
    outOfPhase: [],
    seed: { ...DISPATCH_SEED, partners: [COASTAL], aligner_credits: creditRows(70000, 36) },
  });
  const r = await shipOn(app, 'BD20001');
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal(r.body.goods_value_paise, 2520000);
  assert.equal(r.body.freight_borne_by, 'us');
});

test('a small consignment is the partner`s, and nothing is charged yet', async () => {
  // 2 aligners at ₹700 is ₹1,400.
  const { app } = portal({
    outOfPhase: [],
    seed: { ...DISPATCH_SEED, partners: [COASTAL], aligner_credits: creditRows(70000, 2) },
  });
  const r = await shipOn(app, 'BD20002');
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal(r.body.goods_value_paise, 140000);
  assert.equal(r.body.freight_borne_by, 'partner');
  // And no freight invoice: the courier has not billed us yet.
  assert.equal(r.body.freight_invoice_ref, null);
});

test('the courier bill is recorded and charged on to the partner', async () => {
  const { app, store } = portal({
    outOfPhase: [],
    seed: { ...DISPATCH_SEED, partners: [COASTAL], aligner_credits: creditRows(70000, 2) },
  });
  const cn = await shipOn(app, 'BD20003');

  const r = await call(app, 'POST', `/api/consignments/${cn.body.ref}/courier-charge`, {
    as: 'dispatch', body: { rupees: 145, reference: 'BD-BILL-8891' },
  });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.courier_charge_paise, 14500);
  assert.match(r.body.note, /Charged on to the partner/);

  const line = store._data.invoice_lines.at(-1);
  assert.equal(line.product, 'freight');
  assert.equal(line.amount_paise, 14500, 'what the courier charged, to the rupee');
  assert.equal(line.price_list_id ?? null, null, 'off no price list');
  assert.match(line.description, new RegExp(cn.body.ref));
});

test('on a consignment we bear, the courier bill is recorded and nobody is billed', async () => {
  const { app, store } = portal({
    outOfPhase: [],
    seed: { ...DISPATCH_SEED, partners: [COASTAL], aligner_credits: creditRows(70000, 36) },
  });
  const cn = await shipOn(app, 'BD20004');
  const before = store._data.invoice_lines.length;

  const r = await call(app, 'POST', `/api/consignments/${cn.body.ref}/courier-charge`, {
    as: 'dispatch', body: { rupees: 320 },
  });
  assert.equal(r.status, 200);
  assert.equal(r.body.courier_charge_paise, 32000, 'what our own carriage cost is worth knowing');
  assert.match(r.body.note, /We bear the freight/);
  assert.equal(store._data.invoice_lines.length, before, 'and nothing was billed');
});

test('a box whose value cannot be worked out still ships', async () => {
  // No credit rows at all. A billing question must never hold a box at the
  // loading bay — the gap is left visible instead.
  const { app } = portal({
    outOfPhase: [], seed: { ...DISPATCH_SEED, partners: [COASTAL], aligner_credits: [] },
  });
  const r = await shipOn(app, 'BD20005');
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal(r.body.freight_borne_by, null);
});

// --- what the screen is told it may do ------------------------------------
//
// Added 07-12-2026, after packing a box through the screens as a dispatcher.
// The panel drew "Close the box" from the lifecycle and two conditions it
// checked itself — a photograph, a waybill — and knew nothing about the
// third, that quality must have passed every set. So the button was drawn,
// pressed, and refused with a 409, which is exactly what this portal says it
// does not do: a control the server would refuse is disabled with the reason
// beside it.

test('a box says which moves are open, and why the others are not', async () => {
  const { app } = seed();
  // c-884 has a rejected set in it, so closing is refused on quality.
  const box = await makeBox(app, 'c-884');
  await packWithPhoto(app, box, { weight_grams: 240 });

  const r = await call(app, 'GET', `/api/boxes/${box.body.ref}`, { as: 'dispatch' });
  assert.equal(r.status, 200);

  const close = (r.body.next ?? []).find((m) => m.to === 'closed');
  assert.ok(close, 'the closing move is not offered at all, so no reason can be shown');
  assert.equal(close.ok, false);
  assert.match(close.reason, /quality/i, `the reason does not name quality: ${close.reason}`);

  // And the refusal it predicts is the one that actually happens.
  const tried = await call(app, 'POST', `/api/boxes/${box.body.ref}/state`, {
    as: 'dispatch', body: { to: 'closed' },
  });
  assert.equal(tried.status, 409);
});

test('with quality passed and the photograph taken, closing is open', async () => {
  const { app } = seed();
  const box = await makeBox(app, 'c-869');     // both sets passed
  await packWithPhoto(app, box, { weight_grams: 240 });

  const r = await call(app, 'GET', `/api/boxes/${box.body.ref}`, { as: 'dispatch' });
  const close = (r.body.next ?? []).find((m) => m.to === 'closed');
  assert.ok(close?.ok, `closing is still refused: ${close?.reason}`);

  const done = await call(app, 'POST', `/api/boxes/${box.body.ref}/state`, {
    as: 'dispatch', body: { to: 'closed' },
  });
  assert.equal(done.status, 200);
});

test('with no photograph the box says so before anybody presses anything', async () => {
  const { app } = seed();
  const box = await makeBox(app, 'c-869');

  const r = await call(app, 'GET', `/api/boxes/${box.body.ref}`, { as: 'dispatch' });
  const close = (r.body.next ?? []).find((m) => m.to === 'closed');
  assert.equal(close?.ok, false);
  assert.match(close.reason, /photograph/i, `the reason does not name the photograph: ${close?.reason}`);
});
