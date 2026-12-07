import { test } from 'node:test';
import assert from 'node:assert/strict';

import { portal, call, SEED } from './harness.js';

const seed = () => portal({
  outOfPhase: [],
  seed: {
    ...SEED,
    plans: [
      { _id: 'pl-ok', case_id: 'c-869', partner_id: 'p-coastal', version: 1,
        state: 'approved', approval_id: 'ap-1', approved_by: 'u-09',
        plan_file_id: 'f-plan-1', upper_count: 18, lower_count: 16,
        created_at: new Date('2026-11-20'), created_by: 'u-10' },
      // Marked approved, no sealed approval. Nothing may be made from it.
      { _id: 'pl-bad', case_id: 'c-877', partner_id: 'p-northline', version: 1,
        state: 'approved', approval_id: null, approved_by: 'u-09',
        plan_file_id: 'f-plan-bad', upper_count: 16, lower_count: 14,
        created_at: new Date('2026-11-19'), created_by: 'u-10' },
      { _id: 'pl-draft', case_id: 'c-884', partner_id: 'p-coastal', version: 1,
        state: 'draft', plan_file_id: null, upper_count: null, lower_count: null,
        created_at: new Date('2026-11-25'), created_by: 'u-10' },
    ],
    approvals: [
      { _id: 'ap-1', at: new Date('2026-11-20'), plan_id: 'pl-ok', plan_version: 1,
        case_ref: 'AVM-2026-0869', approver_name: 'Dr. A', approver_registration: 'MH-DC-44120',
        payload_fingerprint: 'seeded', upper_count: 18, lower_count: 16,
        password_reentered: true, actor_id: 'u-09', actor_role: 'orthodontist',
        created_by: 'u-09', release: '0.1.0-test' },
    ],
    // The order the floor is working. A batch runs a scheduled order and
    // nothing else, so every batch below is opened against this one.
    print_orders: [
      { _id: 'po-x', case_id: 'c-869', plan_id: 'pl-ok', arch: 'both',
        set_from: 1, set_to: 18, type: 'new', urgency: 'normal',
        needed_by: new Date('2026-12-04'), state: 'scheduled',
        created_at: new Date('2026-11-21'), created_by: 'u-13' },
    ],
    // The trays that order covers. A scan and a quality result name one of
    // these now: `set_id` used to be a free string checked against nothing,
    // so a permanent register row could name a set belonging to no order and
    // no case at all.
    sets: Array.from({ length: 6 }, (_, i) => ({
      _id: `S-00${i + 1}`,
      ref: `AVM-2026-0869-U0${i + 1}`,
      print_order_id: 'po-x',
      case_id: 'c-869',
      plan_id: 'pl-ok',
      arch: 'upper',
      number: i + 1,
      made_count: 0,
      state: 'planned',
      created_at: new Date('2026-11-21'), created_by: 'u-13',
    })),
    machines: [
      { _id: 'm-t1', ref: 'Trimmer 1', type: 'trimmer', station: 'trim-1', state: 'running',
        software_version: '2.1.4', calibration_due: new Date('2027-06-30'),
        created_at: new Date(), created_by: 'u-13' },
      // Past its calibration date.
      { _id: 'm-t2', ref: 'Trimmer 2', type: 'trimmer', station: 'trim-2', state: 'idle',
        software_version: '2.1.4', calibration_due: new Date('2026-10-01'),
        created_at: new Date(), created_by: 'u-13' },
    ],
    material_lots: [
      { _id: 'l-b', ref: 'LOT-2611-B', item: 'sheet-0.75', lot_number: 'S-99118',
        supplier: 'Coastal Polymers', received_at: new Date('2026-11-26'),
        quantity: 500, quantity_left: 500, unit: 'sheet',
        test_certificate: 'tc-b', state: 'in_use',
        created_at: new Date(), created_by: 'u-12' },
      // Refused at goods receipt: no test certificate.
      { _id: 'l-a', ref: 'LOT-2611-A', item: 'sheet-0.75', lot_number: 'S-99117',
        supplier: 'Coastal Polymers', received_at: new Date('2026-11-26'),
        quantity: 500, quantity_left: 500, unit: 'sheet',
        test_certificate: null, state: 'received',
        created_at: new Date(), created_by: 'u-12' },
      { _id: 'l-c', ref: 'LOT-2611-C', item: 'sheet-0.75', lot_number: 'S-99119',
        supplier: 'Coastal Polymers', received_at: new Date('2026-11-26'),
        quantity: 500, quantity_left: 500, unit: 'sheet',
        test_certificate: 'tc-c', state: 'on_hold',
        created_at: new Date(), created_by: 'u-12' },
    ],
    documents: [
      { _id: 'doc-1', number: 'WI-014', title: 'Trimming', version: '3', state: 'live',
        station: 'trim-1', approved_by: 'u-13',
        created_at: new Date(), created_by: 'u-13' },
    ],
    stock_items: [
      { _id: 'si-1', code: 'sheet-0.75', name: 'Sheet 0.75mm', unit: 'sheet',
        reorder_level: 200, created_at: new Date(), created_by: 'u-12' },
      { _id: 'si-2', code: 'resin-a', name: 'Resin A', unit: 'kg',
        reorder_level: 10, created_at: new Date(), created_by: 'u-12' },
    ],
    purchase_orders: [
      { _id: 'po-1', ref: 'PO-2026-0088', vendor_name: 'Coastal Polymers',
        state: 'approved', lines: [], total_paise: 0, tax_paise: 0,
        created_at: new Date(), created_by: 'u-11' },
    ],
  },
});

// --- the rule everything else protects ------------------------------------

test('a print order cannot be raised from an unapproved plan', async () => {
  const { app } = seed();
  const r = await call(app, 'POST', '/api/print-orders', {
    as: 'prodHead',
    body: { case_id: 'c-884', plan_id: 'pl-draft', arch: 'both', set_from: 1, set_to: 18, type: 'new' },
  });
  assert.equal(r.status, 409);
  assert.match(r.body.error, /no medicolegal approval/);
});

test('a print order cannot be raised from a plan with no sealed approval', async () => {
  const { app } = seed();
  const r = await call(app, 'POST', '/api/print-orders', {
    as: 'prodHead',
    body: { case_id: 'c-877', plan_id: 'pl-bad', arch: 'both', set_from: 1, set_to: 16, type: 'new' },
  });
  assert.equal(r.status, 409);
  assert.match(r.body.error, /carries no sealed approval/);
});

test('a print order from a properly approved plan is raised', async () => {
  const { app } = seed();
  const r = await call(app, 'POST', '/api/print-orders', {
    as: 'prodHead',
    body: { case_id: 'c-869', plan_id: 'pl-ok', arch: 'both', set_from: 1, set_to: 18, type: 'new' },
  });
  assert.equal(r.status, 201);
  assert.equal(r.body.state, 'raised');
});

// --- the floor ------------------------------------------------------------

test('a batch cannot be opened against a print order that does not exist', async () => {
  const { app } = seed();
  const r = await call(app, 'POST', '/api/batches', {
    as: 'operator',
    body: { machine_id: 'm-t1', station: 'trim-1', print_order_id: 'po-nowhere' },
  });
  assert.equal(r.status, 400);
  assert.match(r.body.error, /No such print order/);
});

test('nor against an order that has not been scheduled', async () => {
  const { app } = seed();
  const order = await call(app, 'POST', '/api/print-orders', {
    as: 'prodHead',
    body: { case_id: 'c-869', plan_id: 'pl-ok', arch: 'both', set_from: 1, set_to: 18, type: 'new' },
  });
  assert.equal(order.body.state, 'raised');

  const r = await call(app, 'POST', '/api/batches', {
    as: 'operator',
    body: { machine_id: 'm-t1', station: 'trim-1', print_order_id: order.body._id },
  });
  assert.equal(r.status, 409);
  assert.match(r.body.error, /has been scheduled/);
});

test('a batch opened against an order takes the case from it', async () => {
  const { app } = seed();
  const r = await call(app, 'POST', '/api/batches', {
    as: 'operator',
    body: { machine_id: 'm-t1', station: 'trim-1', print_order_id: 'po-x' },
  });
  assert.equal(r.status, 201);
  assert.equal(r.body.case_id, 'c-869');
});

test('a lot on hold does not go into a batch', async () => {
  const { app } = seed();
  const batch = await call(app, 'POST', '/api/batches', {
    as: 'operator',
    body: { machine_id: 'm-t1', station: 'trim-1', print_order_id: 'po-x', case_id: 'c-869', lot_ids: ['l-b'] },
  });
  assert.equal(batch.status, 201);

  const r = await call(app, 'POST', `/api/batches/${batch.body.ref}/issue`, {
    as: 'inventory', body: { lot_id: 'l-c', quantity: 10, unit: 'sheet' },
  });
  assert.equal(r.status, 409);
  assert.match(r.body.error, /LOT-2611-C is on_hold/);
});

test('a lot with no test certificate is not released into use', async () => {
  const { app } = seed();
  const r = await call(app, 'POST', '/api/lots/LOT-2611-A/state', {
    as: 'inventory', body: { to: 'in_use' },
  });
  assert.equal(r.status, 409);
  assert.match(r.body.error, /without its test certificate/);
});

test('nothing runs on a machine past its calibration date', async () => {
  const { app } = seed();
  // The production head, because the operator in these tests works trim-1
  // and this machine is at trim-2 — scope would refuse them first, which is
  // its own test below.
  const batch = await call(app, 'POST', '/api/batches', {
    as: 'prodHead',
    body: { machine_id: 'm-t2', station: 'trim-2', print_order_id: 'po-x', lot_ids: [] },
  });
  const r = await call(app, 'POST', `/api/batches/${batch.body.ref}/scan`, {
    as: 'prodHead', body: { set_id: 'S-001', station: 'trim-2' },
  });
  assert.equal(r.status, 409);
  assert.match(r.body.error, /past its calibration date/);
});

test('an operator sees only their own station', async () => {
  const { app } = seed();
  const elsewhere = await call(app, 'POST', '/api/batches', {
    as: 'prodHead',
    body: { machine_id: 'm-t1', station: 'trim-9', print_order_id: 'po-x', lot_ids: [] },
  });
  const r = await call(app, 'POST', `/api/batches/${elsewhere.body.ref}/scan`, {
    as: 'operator', body: { set_id: 'S-001', station: 'trim-9' },
  });
  assert.equal(r.status, 404, 'an operator reached a batch at another station');
});

test('a scan records the machine, its software and the instruction on the floor', async () => {
  const { app, store } = seed();
  const batch = await call(app, 'POST', '/api/batches', {
    as: 'operator',
    body: { machine_id: 'm-t1', station: 'trim-1', print_order_id: 'po-x', case_id: 'c-869', lot_ids: ['l-b'] },
  });
  const r = await call(app, 'POST', `/api/batches/${batch.body.ref}/scan`, {
    as: 'operator', body: { set_id: 'S-001', station: 'trim-1' },
  });
  assert.equal(r.status, 201);

  const scan = store._data.station_scans.at(-1);
  assert.equal(scan.machine_id, 'm-t1');
  assert.equal(scan.machine_software_version, '2.1.4');
  // The field most systems leave out, and the one that makes a recall
  // provable rather than merely plausible.
  assert.equal(scan.work_instruction, 'WI-014');
  assert.equal(scan.work_instruction_version, '3');
  assert.equal(scan.release, '0.1.0-test');
  assert.equal(scan.actor_id, 'u-14');
});

test('a batch on hold stops everything going through a station', async () => {
  const { app } = seed();
  const batch = await call(app, 'POST', '/api/batches', {
    as: 'operator',
    body: { machine_id: 'm-t1', station: 'trim-1', print_order_id: 'po-x', lot_ids: ['l-b'] },
  });
  await call(app, 'POST', `/api/batches/${batch.body.ref}/state`, {
    as: 'quality', body: { to: 'held', reason: 'sharp edges reported on this machine' },
  });
  const r = await call(app, 'POST', `/api/batches/${batch.body.ref}/scan`, {
    as: 'operator', body: { set_id: 'S-002', station: 'trim-1' },
  });
  assert.equal(r.status, 409);
  assert.match(r.body.error, /on hold/);
});

test('issuing material takes it off the lot and writes where it went', async () => {
  const { app, store } = seed();
  const batch = await call(app, 'POST', '/api/batches', {
    as: 'operator',
    body: { machine_id: 'm-t1', station: 'trim-1', print_order_id: 'po-x', case_id: 'c-869', lot_ids: [] },
  });
  const r = await call(app, 'POST', `/api/batches/${batch.body.ref}/issue`, {
    as: 'inventory', body: { lot_id: 'l-b', quantity: 36, unit: 'sheet' },
  });
  assert.equal(r.status, 201);
  assert.equal(r.body.left, 464);

  const issue = store._data.material_issues.at(-1);
  assert.equal(issue.lot_ref, 'LOT-2611-B');
  assert.equal(issue.quantity, 36);
  assert.equal(issue.case_id, 'c-869');
});

test('more material than the lot has left is refused', async () => {
  const { app } = seed();
  const batch = await call(app, 'POST', '/api/batches', {
    as: 'operator',
    body: { machine_id: 'm-t1', station: 'trim-1', print_order_id: 'po-x', lot_ids: [] },
  });
  const r = await call(app, 'POST', `/api/batches/${batch.body.ref}/issue`, {
    as: 'inventory', body: { lot_id: 'l-b', quantity: 900, unit: 'sheet' },
  });
  assert.equal(r.status, 409);
  assert.match(r.body.error, /500 sheet left, less than the 900/);
});

// --- quality --------------------------------------------------------------

test('Quality Check alone passes or rejects a set', async () => {
  const { app } = seed();
  const body = { set_id: 'S-001', batch_id: 'b-x', result: 'pass' };
  for (const who of ['operator', 'prodHead', 'admin', 'super', 'dispatch']) {
    const r = await call(app, 'POST', '/api/quality', { as: who, body });
    assert.ok(r.status === 403 || r.status === 404, `${who} could judge a set (${r.status})`);
  }
});

test('a reject names the defect, or it is not recorded', async () => {
  const { app } = seed();
  const batch = await call(app, 'POST', '/api/batches', {
    as: 'operator',
    body: { machine_id: 'm-t1', station: 'trim-1', print_order_id: 'po-x', case_id: 'c-869', lot_ids: ['l-b'] },
  });

  const bare = await call(app, 'POST', '/api/quality', {
    as: 'quality',
    body: { set_id: 'S-001', batch_id: batch.body._id, result: 'reject' },
  });
  assert.equal(bare.status, 400);
  assert.match(bare.body.error, /without naming the defect/);

  const named = await call(app, 'POST', '/api/quality', {
    as: 'quality',
    body: { set_id: 'S-001', batch_id: batch.body._id, result: 'reject', defect: 'sharp edge, distal of 16' },
  });
  assert.equal(named.status, 201);
});

test('a reject is counted on the batch and recorded in the register', async () => {
  const { app, store } = seed();
  const batch = await call(app, 'POST', '/api/batches', {
    as: 'operator',
    body: { machine_id: 'm-t1', station: 'trim-1', print_order_id: 'po-x', case_id: 'c-869', lot_ids: ['l-b'] },
  });
  for (let i = 0; i < 3; i += 1) {
    await call(app, 'POST', '/api/quality', {
      as: 'quality',
      // S-001 to S-003. This read `S-00${i}` and so judged `S-000`, a set
      // that has never existed — and every assertion passed, because
      // nothing checked. That is the whole reason this record was added.
      body: { set_id: `S-00${i + 1}`, batch_id: batch.body._id, result: 'reject', defect: 'sharp edge' },
    });
  }
  // The register is the record. Three reject rows, and nothing stored on the
  // batch — the count on the screen is read from these rows.
  assert.equal(store._data.quality_results.filter((q) => q.result === 'reject').length, 3);
  assert.equal(store._data.batches.find((b) => b._id === batch.body._id).reject_count,
    undefined, 'the batch should keep no count of its own');

  // And the screen gets the right figure anyway, counted on the way out.
  const shown = await call(app, 'GET', `/api/batches/${batch.body.ref}`, { as: 'prodHead' });
  assert.equal(shown.status, 200, JSON.stringify(shown.body));
  assert.equal(shown.body.reject_count, 3, 'counted from the register, not stored');
});

test('a non-conformance closes only with evidence', async () => {
  const { app } = seed();
  const made = await call(app, 'POST', '/api/nonconformances', {
    as: 'quality',
    body: { what_happened: '18 trim rejects on Trimmer 1 in one shift', batch_id: 'b-x' },
  });
  assert.equal(made.status, 201);
  assert.match(made.body.ref, /^NC-\d{4}-\d{3}$/);

  const ref = made.body.ref;
  for (const to of ['contained', 'cause_found']) {
    const r = await call(app, 'POST', `/api/nonconformances/${ref}/state`, { as: 'quality', body: { to } });
    assert.equal(r.status, 200, `${to} failed`);
  }
  await call(app, 'POST', `/api/nonconformances/${ref}/state`, { as: 'prodHead', body: { to: 'action_set' } });
  await call(app, 'POST', `/api/nonconformances/${ref}/state`, { as: 'quality', body: { to: 'checked' } });

  const bare = await call(app, 'POST', `/api/nonconformances/${ref}/state`, {
    as: 'quality', body: { to: 'closed' },
  });
  assert.equal(bare.status, 409);
  assert.match(bare.body.error, /evidence that the action worked/);

  await call(app, 'POST', `/api/nonconformances/${ref}`, {
    as: 'quality', body: { evidence: ['blade changed 18-10, 200 sets since with no rejects'] },
  });
  const closed = await call(app, 'POST', `/api/nonconformances/${ref}/state`, {
    as: 'quality', body: { to: 'closed' },
  });
  assert.equal(closed.status, 200);
});

// --- stock and purchase ---------------------------------------------------

test('what needs ordering is worked out, not noticed', async () => {
  const { app } = seed();
  const { body } = await call(app, 'GET', '/api/stock/low', { as: 'purchase' });
  // resin-a has no lot on the shelf at all, so it is the one to order.
  assert.equal(body.total, 1);
  assert.equal(body.rows[0].code, 'resin-a');
  assert.equal(body.rows[0].on_hand, 0);
});

test('on hand is counted from the lots, and a lot on hold is not on hand', async () => {
  const { app } = seed();
  const { body } = await call(app, 'GET', '/api/stock', { as: 'purchase' });
  const sheet = body.rows.find((s) => s.code === 'sheet-0.75');
  // l-b in use (500) and l-a received (500) count; l-c on hold (500) does not.
  assert.equal(sheet.on_hand, 1000);
});

test('and a lot put on hold leaves the shelf', async () => {
  const { app } = seed();
  const held = await call(app, 'POST', '/api/lots/LOT-2611-B/state', {
    as: 'inventory', body: { to: 'on_hold', reason: 'supplier recall notice' },
  });
  assert.equal(held.status, 200);

  const { body } = await call(app, 'GET', '/api/stock', { as: 'purchase' });
  const sheet = body.rows.find((s) => s.code === 'sheet-0.75');
  assert.equal(sheet.on_hand, 500);
});

test('goods arrive as a received lot, not a usable one', async () => {
  const { app, store } = seed();
  const r = await call(app, 'POST', '/api/purchase-orders/PO-2026-0088/receive', {
    as: 'inventory',
    body: {
      item: 'sheet-0.75', lot_number: 'S-99200', quantity: 400, unit: 'sheet',
      condition: 'good', test_certificate: null,
    },
  });
  assert.equal(r.status, 201);
  assert.equal(r.body.state, 'received');
  assert.match(r.body.ref, /^LOT-\d{4}-[A-Z]+$/);
  assert.match(r.body.note, /cannot be released into use yet/);

  // And the receipt is in the register with the vendor and the condition.
  const receipt = store._data.goods_receipts.at(-1);
  assert.equal(receipt.vendor_name, 'Coastal Polymers');
  assert.equal(receipt.condition, 'good');
  assert.equal(receipt.purchase_order_ref, 'PO-2026-0088');
});

test('a lot with its certificate can be released into use', async () => {
  const { app } = seed();
  const made = await call(app, 'POST', '/api/purchase-orders/PO-2026-0088/receive', {
    as: 'inventory',
    body: {
      item: 'sheet-0.75', lot_number: 'S-99201', quantity: 400, unit: 'sheet',
      condition: 'good', test_certificate: 'tc-99201',
    },
  });
  const r = await call(app, 'POST', `/api/lots/${made.body.ref}/state`, {
    as: 'inventory', body: { to: 'in_use' },
  });
  assert.equal(r.status, 200);
  assert.equal(r.body.state, 'in_use');
});

test('a purchase order has its total worked out in paise', async () => {
  const { app, store } = seed();
  const r = await call(app, 'POST', '/api/purchase-orders', {
    as: 'purchase',
    body: {
      vendor_name: 'Coastal Polymers',
      lines: [{ item: 'sheet-0.75', quantity: 500, unit: 'sheet', rupees_each: 42 }],
      tax_rupees: 3780,
    },
  });
  assert.equal(r.status, 201);
  const po = store._data.purchase_orders.find((p) => p.ref === r.body.ref);
  assert.equal(po.lines[0].rate_paise, 4200);
  assert.equal(po.lines[0].amount_paise, 2100000);
  assert.equal(po.total_paise, 2478000);
});

test('nothing is received against an unapproved order', async () => {
  const { app } = seed();
  const made = await call(app, 'POST', '/api/purchase-orders', {
    as: 'purchase',
    body: { vendor_name: 'Someone', lines: [{ item: 'x', quantity: 1, unit: 'ea', rupees_each: 1 }] },
  });
  const r = await call(app, 'POST', `/api/purchase-orders/${made.body.ref}/receive`, {
    as: 'inventory',
    body: { item: 'x', lot_number: 'L1', quantity: 1, unit: 'ea', condition: 'good' },
  });
  assert.equal(r.status, 409);
  assert.match(r.body.error, /unapproved order/);
});

// --- the question the whole chain exists to answer ------------------------

test('which cases used this lot — one query, answered from the registers', async () => {
  const { app } = seed();

  const batch = await call(app, 'POST', '/api/batches', {
    as: 'operator',
    body: { machine_id: 'm-t1', station: 'trim-1', print_order_id: 'po-x', case_id: 'c-869', lot_ids: [] },
  });
  await call(app, 'POST', `/api/batches/${batch.body.ref}/issue`, {
    as: 'inventory', body: { lot_id: 'l-b', quantity: 36, unit: 'sheet' },
  });
  for (const set of ['S-001', 'S-002']) {
    await call(app, 'POST', `/api/batches/${batch.body.ref}/scan`, {
      as: 'operator', body: { set_id: set, station: 'trim-1' },
    });
  }

  const { status, body } = await call(app, 'GET', '/api/trace/lot/LOT-2611-B', { as: 'quality' });
  assert.equal(status, 200);
  assert.equal(body.lot.ref, 'LOT-2611-B');
  assert.equal(body.lot.supplier, 'Coastal Polymers');
  assert.equal(body.issued, 1);
  assert.deepEqual(body.sets.sort(), ['S-001', 'S-002']);
  assert.deepEqual(body.cases.map((c) => c.ref), ['AVM-2026-0869']);
  assert.deepEqual(body.partners, ['p-coastal']);
  assert.equal(body.answered_from, 'registers');
});

test('what went into this case — approval, lots, machines, instructions', async () => {
  const { app } = seed();

  const batch = await call(app, 'POST', '/api/batches', {
    as: 'operator',
    body: { machine_id: 'm-t1', station: 'trim-1', print_order_id: 'po-x', case_id: 'c-869', lot_ids: [] },
  });
  await call(app, 'POST', `/api/batches/${batch.body.ref}/issue`, {
    as: 'inventory', body: { lot_id: 'l-b', quantity: 36, unit: 'sheet' },
  });
  await call(app, 'POST', `/api/batches/${batch.body.ref}/scan`, {
    as: 'operator', body: { set_id: 'S-001', station: 'trim-1' },
  });
  await call(app, 'POST', '/api/quality', {
    as: 'quality', body: { set_id: 'S-001', batch_id: batch.body._id, result: 'pass' },
  });

  const { body } = await call(app, 'GET', '/api/trace/case/AVM-2026-0869', { as: 'quality' });

  assert.equal(body.case.ref, 'AVM-2026-0869');
  assert.equal(body.approvals.length, 1);
  assert.equal(body.approvals[0].approver_name, 'Dr. A');
  assert.equal(body.approvals[0].approver_registration, 'MH-DC-44120');
  assert.deepEqual(body.lots, ['LOT-2611-B']);
  assert.deepEqual(body.machines, ['m-t1']);
  assert.deepEqual(body.instructions, ['WI-014 v3']);
  assert.deepEqual(body.releases, ['0.1.0-test']);
  assert.equal(body.quality.passed, 1);
  assert.equal(body.quality.rejected, 0);
  assert.equal(body.answered_from, 'registers');
});

test('a channel partner cannot trace anything', async () => {
  const { app } = seed();
  const r = await call(app, 'GET', '/api/trace/lot/LOT-2611-B', { as: 'partnerA' });
  assert.equal(r.status, 403);
});

// --- the case follows its plan ---------------------------------------------

test('approving a plan moves its case to approved', async () => {
  const { app } = portal({
    seed: {
      ...SEED,
      cases: [
        { _id: 'c-waiting', ref: 'AVM-2026-0990', partner_id: 'p-coastal', state: 'in_planning',
          patient_id: 'pt-2', dentist_id: 'd-1', supply_type: 'full', product: 'aligner',
          prescription: 'sample',
          declaration: true,
          created_at: new Date(), created_by: 'u-07' },
      ],
      plans: [
        { _id: 'pl-waiting', case_id: 'c-waiting', partner_id: 'p-coastal', dentist_id: 'd-1', version: 1,
          state: 'waiting_approval', plan_file_id: 'f-plan-waiting', upper_count: 14, lower_count: 12,
          created_at: new Date(), created_by: 'u-10' },
      ],
    },
  });

  const r = await call(app, 'POST', '/api/plans/pl-waiting/approve', {
    as: 'dentist',
    body: { password_reentered: true, approver_registration: 'MH-DC-44120', checks: { film_watched: true } },
  });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.state, 'approved');
  assert.equal(r.body.case_state, 'approved');
  assert.equal(r.body.case_held, null);
});

test('and the seal stands even when the case cannot follow', async () => {
  const { app } = portal({
    seed: {
      ...SEED,
      // Already dispatched: there is no move from here back to approved.
      cases: [
        { _id: 'c-gone', ref: 'AVM-2026-0991', partner_id: 'p-coastal', state: 'dispatched',
          patient_id: 'pt-2', dentist_id: 'd-1', supply_type: 'full', product: 'aligner',
          prescription: 'sample',
          declaration: true,
          created_at: new Date(), created_by: 'u-07' },
      ],
      plans: [
        { _id: 'pl-late', case_id: 'c-gone', partner_id: 'p-coastal', dentist_id: 'd-1', version: 2,
          state: 'waiting_approval', plan_file_id: 'f-plan-late', upper_count: 10, lower_count: 10,
          created_at: new Date(), created_by: 'u-10' },
      ],
    },
  });

  const r = await call(app, 'POST', '/api/plans/pl-late/approve', {
    as: 'dentist',
    body: { password_reentered: true, approver_registration: 'MH-DC-44120', checks: { film_watched: true } },
  });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.state, 'approved');
  assert.ok(r.body.approval, 'the seal is written');
  assert.equal(r.body.case_state, 'dispatched');
  assert.match(r.body.case_held, /approved/);
});

// --- a territory is named once ---------------------------------------------

test('a lead names an existing territory however it is typed', async () => {
  const { app } = portal({
    seed: {
      ...SEED,
      territories: [
        { _id: 'tr-w', name: 'West', owner_id: 'u-05', target_paise: 0, period: '2026-Q4',
          created_at: new Date(), created_by: 'u-03' },
      ],
    },
  });

  const r = await call(app, 'POST', '/api/leads', {
    as: 'bizdev',
    body: { name: 'Lowercase Dental', territory: 'west', contact_consent: true, consent_method: 'phone' },
  });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  // The sales scope matches the territory by name, so the lead takes the
  // spelling the territory record uses or it is invisible to its owner.
  assert.equal(r.body.territory, 'West');
});

test('and keeps what was typed when no territory of that name exists', async () => {
  const { app } = portal({ outOfPhase: [], seed: { ...SEED, territories: [] } });
  const r = await call(app, 'POST', '/api/leads', {
    as: 'bizdev',
    body: { name: 'Nowhere Dental', territory: 'narnia', contact_consent: true, consent_method: 'phone' },
  });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal(r.body.territory, 'narnia');
});

// --- the tray is a record -------------------------------------------------
//
// Added 05-12-2026. The factory made these, scanned them at every station
// and passed or rejected them, and the portal had no record of one: a set
// was a number range on its parents and a free-text string on two permanent
// register rows.

test('raising an order brings its trays into existence', async () => {
  const { app, store } = seed();
  const r = await call(app, 'POST', '/api/print-orders', {
    as: 'prodHead',
    body: { case_id: 'c-869', plan_id: 'pl-ok', arch: 'both', set_from: 1, set_to: 4, type: 'new' },
  });
  assert.equal(r.status, 201);

  const made = store._data.sets.filter((s) => s.print_order_id === String(r.body._id));
  assert.equal(made.length, 8, 'both arches, four stages each');
  assert.ok(made.every((s) => s.state === 'planned'));

  // Named the way the floor says it, and the way the tray is marked.
  assert.ok(made.some((s) => s.ref === 'AVM-2026-0869-U01'));
  assert.ok(made.some((s) => s.ref === 'AVM-2026-0869-L04'));
});

test('a remake order picks up the same trays rather than doubling them', async () => {
  const { app, store } = seed();
  const first = await call(app, 'POST', '/api/print-orders', {
    as: 'prodHead',
    body: { case_id: 'c-869', plan_id: 'pl-ok', arch: 'upper', set_from: 1, set_to: 3, type: 'new' },
  });
  const before = store._data.sets.length;

  const remake = await call(app, 'POST', '/api/print-orders', {
    as: 'prodHead',
    body: { case_id: 'c-869', plan_id: 'pl-ok', arch: 'upper', set_from: 1, set_to: 3, type: 'remake' },
  });
  assert.equal(remake.status, 201);
  assert.equal(store._data.sets.length, before, 'upper one came round again as a second record');

  // And it is the remake order working them now.
  const tray = store._data.sets.find((s) => s.ref === 'AVM-2026-0869-U01');
  assert.equal(tray.print_order_id, String(remake.body._id));
  assert.notEqual(String(first.body._id), String(remake.body._id));
});

test('an order cannot be raised against another case\'s plan', async () => {
  const { app } = seed();
  const r = await call(app, 'POST', '/api/print-orders', {
    as: 'prodHead',
    // pl-ok is c-869's plan, sealed and approved. c-877 is a different case.
    body: { case_id: 'c-877', plan_id: 'pl-ok', arch: 'upper', set_from: 1, set_to: 2, type: 'new' },
  });
  assert.equal(r.status, 409);
  assert.match(r.body.error, /belongs to a different case/);
});

test('a scan cannot name a set that does not exist', async () => {
  const { app } = seed();
  const batch = await call(app, 'POST', '/api/batches', {
    as: 'operator',
    body: { machine_id: 'm-t1', station: 'trim-1', print_order_id: 'po-x', lot_ids: ['l-b'] },
  });
  const r = await call(app, 'POST', `/api/batches/${batch.body.ref}/scan`, {
    as: 'operator', body: { set_id: 'S-nobody', station: 'trim-1' },
  });
  assert.equal(r.status, 400);
  assert.match(r.body.error, /No such set/);
});

test('a scan cannot name a set from another order', async () => {
  const { app, store } = seed();
  // A tray that exists, on an order this batch is not working.
  store._data.sets.push({
    _id: 'S-else', ref: 'AVM-2026-0877-U01', print_order_id: 'po-other',
    case_id: 'c-877', plan_id: 'pl-9', arch: 'upper', number: 1,
    made_count: 0, state: 'planned', created_at: new Date(), created_by: 'u-13',
  });
  const batch = await call(app, 'POST', '/api/batches', {
    as: 'operator',
    body: { machine_id: 'm-t1', station: 'trim-1', print_order_id: 'po-x', lot_ids: ['l-b'] },
  });
  const r = await call(app, 'POST', `/api/batches/${batch.body.ref}/scan`, {
    as: 'operator', body: { set_id: 'AVM-2026-0877-U01', station: 'trim-1' },
  });
  assert.equal(r.status, 409);
  assert.match(r.body.error, /different print order/);
});

test('a batch takes its case from its order, not from the request', async () => {
  const { app, store } = seed();
  const batch = await call(app, 'POST', '/api/batches', {
    as: 'operator',
    body: {
      machine_id: 'm-t1', station: 'trim-1', print_order_id: 'po-x',
      case_id: 'c-877',                 // a case this order never named
      lot_ids: ['l-b'],
    },
  });
  assert.equal(batch.status, 201);
  const row = store._data.batches.find((b) => b.ref === batch.body.ref);
  assert.equal(row.case_id, 'c-869');
});

test('a judged tray follows its result, and a register row says which tray', async () => {
  const { app, store } = seed();
  const batch = await call(app, 'POST', '/api/batches', {
    as: 'operator',
    body: { machine_id: 'm-t1', station: 'trim-1', print_order_id: 'po-x', lot_ids: ['l-b'] },
  });

  const pass = await call(app, 'POST', '/api/quality', {
    as: 'quality', body: { set_id: 'AVM-2026-0869-U01', batch_id: batch.body._id, result: 'pass' },
  });
  assert.equal(pass.status, 201);
  assert.equal(store._data.sets.find((s) => s._id === 'S-001').state, 'checked');

  const bad = await call(app, 'POST', '/api/quality', {
    as: 'quality',
    body: { set_id: 'S-002', batch_id: batch.body._id, result: 'reject', defect: 'sharp edge' },
  });
  assert.equal(bad.status, 201);
  const rejected = store._data.sets.find((s) => s._id === 'S-002');
  assert.equal(rejected.state, 'rejected');
  assert.match(rejected.rejected_reason, /sharp edge/);

  // The register keeps the name a person reads, not only the id.
  const row = store._data.quality_results.at(-1);
  assert.equal(row.set_ref, 'AVM-2026-0869-U02');
});
