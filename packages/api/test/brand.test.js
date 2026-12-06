// The brand a white-label partner is known by, through the routes.
//
// The kit is built on our side — a channel partner holds Read in the
// partners area. What is theirs, and could be nobody else's, is signing off
// the proof and the printed sample: those are what their customers judge
// them by.

import test from 'node:test';
import assert from 'node:assert/strict';

import { portal, call, SEED } from './harness.js';

const seed = () => portal({
  outOfPhase: [],
  seed: {
    ...SEED,
    // The harness carries no partner accounts of its own — the case book
    // reaches them by id and never needed the rows. A brand belongs to an
    // account, so here they are.
    partners: [
      { _id: 'p-coastal', ref: 'CP-0001', name: 'Coastal Dental Supplies',
        engagements: [{ kind: 'oem', box_level: 'custom' }], territory: 'South',
        city: 'Chennai', gstin: '33AAAAA0000A1Z5', state: 'live',
        created_at: new Date('2026-11-01'), created_by: 'u-05' },
      { _id: 'p-northline', ref: 'CP-0003', name: 'Northline Dental',
        engagements: [{ kind: 'oem', box_level: 'custom' }], territory: 'North',
        city: 'Delhi', gstin: '07DDDDD0000D1Z5', state: 'live',
        created_at: new Date('2026-11-01'), created_by: 'u-05' },
      // Not white label: its boxes carry our brand.
      { _id: 'p-dentique', ref: 'CP-0002', name: 'Dentique Clinics',
        engagements: [{ kind: 'distributor' }], territory: 'West',
        city: 'Pune', gstin: '27BBBBB0000B1Z5', state: 'live',
        created_at: new Date('2026-11-01'), created_by: 'u-05' },
    ],
    brand_kits: [],
    files: [
      ...(SEED.files ?? []),
      { _id: 'f-logo', kind: 'brand_logo', filename: 'coastal.ai',
        content_type: 'application/illustrator', size_bytes: 40000,
        sha256: 'a'.repeat(64), partner_id: 'p-coastal', state: 'uploaded',
        created_at: new Date(), created_by: 'u-07' },
      { _id: 'f-art', kind: 'brand_artwork', filename: 'box.pdf',
        content_type: 'application/pdf', size_bytes: 900000,
        sha256: 'b'.repeat(64), partner_id: 'p-coastal', state: 'uploaded',
        created_at: new Date(), created_by: 'u-07' },
      { _id: 'f-proof', kind: 'brand_proof', filename: 'proof.pdf',
        content_type: 'application/pdf', size_bytes: 500000,
        sha256: 'c'.repeat(64), partner_id: 'p-coastal', state: 'uploaded',
        created_at: new Date(), created_by: 'u-07' },
      { _id: 'f-shot', kind: 'brand_proof', filename: 'sample.jpg',
        content_type: 'image/jpeg', size_bytes: 300000,
        sha256: 'd'.repeat(64), partner_id: 'p-coastal', state: 'uploaded',
        created_at: new Date(), created_by: 'u-07' },
      // Another partner's logo, to prove a file id somebody happens to know
      // does not reach this account's kit.
      { _id: 'f-theirs', kind: 'brand_logo', filename: 'northline.ai',
        content_type: 'application/illustrator', size_bytes: 40000,
        sha256: 'e'.repeat(64), partner_id: 'p-northline', state: 'uploaded',
        created_at: new Date(), created_by: 'u-08' },
    ],
  },
});

const ref = 'CP-0001';

async function draftKit(app) {
  const made = await call(app, 'POST', `/api/partners/${ref}/brand`, {
    as: 'admin', body: { brand_name: 'Coastal Clear', support_contact: '+91 90000 11111' },
  });
  await call(app, 'POST', `/api/partners/${ref}/brand/1`, {
    as: 'admin',
    body: {
      logo_file_id: 'f-logo', logo_reversed_file_id: 'f-logo',
      artwork_file_id: 'f-art',
      colours: [{ name: 'Coastal blue', pantone: '2935 C' }],
      text_lines: ['Coastal Clear, Chennai', 'care@example.com'],
      approver_name: 'Ms. Coastal Owner', approver_contact: '+91 90000 11111',
      rights_declared: true,
    },
  });
  return made;
}

test('a kit is only started on a white-label account', async () => {
  const { app } = seed();
  // CP-0002 is not white label in the sample data.
  const r = await call(app, 'POST', '/api/partners/CP-0002/brand', {
    as: 'admin', body: { brand_name: 'Dentique Clear' },
  });
  assert.equal(r.status, 409);
  assert.match(r.body.error, /not a white-label account/);
});

test('a kit is built, checked, proofed, sampled and approved', async () => {
  const { app, store } = seed();
  const made = await draftKit(app);
  assert.equal(made.status, 201);
  assert.equal(made.body.version, 1);
  assert.equal(made.body.state, 'draft');

  const checking = await call(app, 'POST', `/api/partners/${ref}/brand/1/state`, {
    as: 'admin', body: { to: 'prepress' },
  });
  assert.equal(checking.status, 200);

  // A prepress pass with nothing written is somebody clicking through.
  const silent = await call(app, 'POST', `/api/partners/${ref}/brand/1/state`, {
    as: 'admin', body: { to: 'proof' },
  });
  assert.equal(silent.status, 409);
  assert.match(silent.body.error, /without a written report/);

  await call(app, 'POST', `/api/partners/${ref}/brand/1`, {
    as: 'admin', body: { prepress_note: 'CMYK, 4 mm bleed, fonts outlined. Passed.' },
  });
  const proof = await call(app, 'POST', `/api/partners/${ref}/brand/1/state`, {
    as: 'admin', body: { to: 'proof' },
  });
  assert.equal(proof.status, 200);

  // The partner approves what it will be judged by, holding only Read here.
  await call(app, 'POST', `/api/partners/${ref}/brand/1`, {
    as: 'admin', body: { proof_file_id: 'f-proof' },
  });
  const sample = await call(app, 'POST', `/api/partners/${ref}/brand/1/state`, {
    as: 'partnerA', body: { to: 'sample' },
  });
  assert.equal(sample.status, 200, JSON.stringify(sample.body));

  // Approved on the sample, not on the proof.
  const early = await call(app, 'POST', `/api/partners/${ref}/brand/1/state`, {
    as: 'partnerA', body: { to: 'approved' },
  });
  assert.equal(early.status, 409);
  assert.match(early.body.error, /approved on the sample/);

  await call(app, 'POST', `/api/partners/${ref}/brand/1`, {
    as: 'admin', body: { sample_photo_file_id: 'f-shot' },
  });
  const done = await call(app, 'POST', `/api/partners/${ref}/brand/1/state`, {
    as: 'partnerA', body: { to: 'approved' },
  });
  assert.equal(done.status, 200);
  assert.ok(store._data.brand_kits.find((k) => k.version === 1).approved_at);
});

test('a file from another account does not reach this kit', async () => {
  const { app } = seed();
  await draftKit(app);
  const r = await call(app, 'POST', `/api/partners/${ref}/brand/1`, {
    as: 'admin', body: { logo_file_id: 'f-theirs' },
  });
  assert.equal(r.status, 400);
  assert.match(r.body.error, /not this account's/);
});

test('an approved kit is not edited, and a second version supersedes the first', async () => {
  const { app, store } = seed();
  await draftKit(app);
  for (const [to, body] of [
    ['prepress', {}],
    ['proof', { note: true }],
    ['sample', {}],
    ['approved', {}],
  ]) {
    if (body.note) {
      await call(app, 'POST', `/api/partners/${ref}/brand/1`, {
        as: 'admin', body: { prepress_note: 'Passed.' },
      });
    }
    if (to === 'sample') {
      await call(app, 'POST', `/api/partners/${ref}/brand/1`, {
        as: 'admin', body: { proof_file_id: 'f-proof' },
      });
    }
    if (to === 'approved') {
      await call(app, 'POST', `/api/partners/${ref}/brand/1`, {
        as: 'admin', body: { sample_photo_file_id: 'f-shot' },
      });
    }
    await call(app, 'POST', `/api/partners/${ref}/brand/1/state`, { as: 'admin', body: { to } });
  }
  assert.equal(store._data.brand_kits.find((k) => k.version === 1).state, 'approved');

  // Boxes were printed from it, so it is not edited.
  const edit = await call(app, 'POST', `/api/partners/${ref}/brand/1`, {
    as: 'admin', body: { brand_name: 'Coastal Clear II' },
  });
  assert.equal(edit.status, 409);
  assert.match(edit.body.error, /Start a new version/);

  const second = await call(app, 'POST', `/api/partners/${ref}/brand`, {
    as: 'admin', body: { brand_name: 'Coastal Clear II' },
  });
  assert.equal(second.status, 201);
  assert.equal(second.body.version, 2);
});

test('only one version is open at a time', async () => {
  const { app } = seed();
  await draftKit(app);
  const again = await call(app, 'POST', `/api/partners/${ref}/brand`, {
    as: 'admin', body: { brand_name: 'Coastal Clear' },
  });
  assert.equal(again.status, 409);
  assert.equal(again.body.code, 'ALREADY_OPEN');
});

test('a partner reads its own brand and never another account\'s', async () => {
  const { app } = seed();
  await draftKit(app);
  const mine = await call(app, 'GET', `/api/partners/${ref}/brand`, { as: 'partnerA' });
  assert.equal(mine.status, 200);
  assert.equal(mine.body.current.brand_name, 'Coastal Clear');

  const theirs = await call(app, 'GET', `/api/partners/${ref}/brand`, { as: 'partnerB' });
  assert.equal(theirs.status, 404);
});

// --- the gate before anything is printed ----------------------------------

test('a white-label order is not raised without an approved brand', async () => {
  const { app } = portal({
    outOfPhase: [],
    seed: {
      ...SEED,
      partners: [
        { _id: 'p-coastal', ref: 'CP-0001', name: 'Coastal Dental Supplies',
          engagements: [{ kind: 'oem', box_level: 'custom' }], territory: 'South',
          city: 'Chennai', gstin: '33AAAAA0000A1Z5', state: 'live',
          created_at: new Date('2026-11-01'), created_by: 'u-05' },
      ],
      brand_kits: [
        // Drawn up, not signed off. Nothing is printed from this.
        { _id: 'bk-1', partner_id: 'p-coastal', version: 1, state: 'proof',
          brand_name: 'Coastal Clear', logo_file_id: 'f-logo',
          created_at: new Date(), created_by: 'u-02' },
      ],
      plans: [
        { _id: 'pl-ok', case_id: 'c-869', partner_id: 'p-coastal', dentist_id: 'd-1',
          version: 1, state: 'approved', approval_id: 'ap-1', approved_by: 'u-09',
          plan_file_id: 'f-plan-1', upper_count: 18, lower_count: 16,
          created_at: new Date('2026-11-20'), created_by: 'u-10' },
      ],
    },
  });

  const r = await call(app, 'POST', '/api/print-orders', {
    as: 'prodHead',
    body: { case_id: 'c-869', plan_id: 'pl-ok', arch: 'upper', set_from: 1, set_to: 4, type: 'new' },
  });
  assert.equal(r.status, 409);
  assert.match(r.body.error, /no approved brand kit/);
});

test('an approved brand lets the order through, and the box records the version', async () => {
  const { app, store } = portal({
    outOfPhase: [],
    seed: {
      ...SEED,
      partners: [
        { _id: 'p-coastal', ref: 'CP-0001', name: 'Coastal Dental Supplies',
          engagements: [{ kind: 'oem', box_level: 'custom' }], territory: 'South',
          city: 'Chennai', gstin: '33AAAAA0000A1Z5', state: 'live',
          created_at: new Date('2026-11-01'), created_by: 'u-05' },
      ],
      brand_kits: [
        { _id: 'bk-1', partner_id: 'p-coastal', version: 3, state: 'approved',
          brand_name: 'Coastal Clear', logo_file_id: 'f-logo',
          created_at: new Date(), created_by: 'u-02' },
      ],
      plans: [
        { _id: 'pl-ok', case_id: 'c-869', partner_id: 'p-coastal', dentist_id: 'd-1',
          version: 1, state: 'approved', approval_id: 'ap-1', approved_by: 'u-09',
          plan_file_id: 'f-plan-1', upper_count: 18, lower_count: 16,
          created_at: new Date('2026-11-20'), created_by: 'u-10' },
      ],
    },
  });

  const order = await call(app, 'POST', '/api/print-orders', {
    as: 'prodHead',
    body: { case_id: 'c-869', plan_id: 'pl-ok', arch: 'upper', set_from: 1, set_to: 4, type: 'new' },
  });
  assert.equal(order.status, 201);

  const box = await call(app, 'POST', '/api/boxes', {
    as: 'dispatch',
    body: { case_id: 'c-869', set_from: 1, set_to: 4, packaging_type: 'standard' },
  });
  assert.equal(box.status, 201);

  // The version, not a copy of the artwork. A reprint six months later
  // would otherwise quietly use whatever kit is current by then.
  const row = store._data.boxes.find((b) => b.ref === box.body.ref);
  assert.equal(row.brand_kit_version, 3);
});

// --- what the brand costs them --------------------------------------------
//
// Added 06-12-2026 with Gaurav's figures: ₹5,000 once for the template work,
// ₹100 on every custom-branded box. The rule half is tested in core; this is
// the half that matters, which is whether approving a kit actually puts the
// fee on a bill.

const approveKit = async (app, version = 1) => {
  for (const to of ['prepress', 'proof', 'sample', 'approved']) {
    if (to === 'proof') {
      await call(app, 'POST', `/api/partners/${ref}/brand/${version}`, {
        as: 'admin', body: { prepress_note: 'Passed.' },
      });
    }
    if (to === 'sample') {
      await call(app, 'POST', `/api/partners/${ref}/brand/${version}`, {
        as: 'admin', body: { proof_file_id: 'f-proof' },
      });
    }
    if (to === 'approved') {
      await call(app, 'POST', `/api/partners/${ref}/brand/${version}`, {
        as: 'admin', body: { sample_photo_file_id: 'f-shot' },
      });
    }
    await call(app, 'POST', `/api/partners/${ref}/brand/${version}/state`, {
      as: 'admin', body: { to },
    });
  }
};

const setupLines = (store) => (store._data.invoice_lines ?? [])
  .filter((l) => l.product === 'brand_setup');

test('approving the template puts the one-time fee on a bill', async () => {
  const { app, store } = seed();
  await draftKit(app);
  assert.equal(setupLines(store).length, 0, 'nothing is charged for a kit being drawn');

  await approveKit(app);

  const lines = setupLines(store);
  assert.equal(lines.length, 1, 'the fee was charged once');
  assert.equal(lines[0].amount_paise, 500000, '₹5,000');
  assert.equal(lines[0].partner_id, 'p-coastal');
  // It belongs to the account and to no case: a template is bought once by
  // the firm, not by a patient's box.
  assert.equal(lines[0].case_ref, null);

  // And an invoice to carry it, with GST on top.
  const invoice = (store._data.invoices ?? []).find((i) => i.ref === lines[0].invoice_ref);
  assert.ok(invoice, 'the line names an invoice that exists');
  assert.equal(invoice.total_paise, 590000, '₹5,000 plus 18%');
  assert.equal(invoice.tax_paise, 90000);
  assert.equal(invoice.state, 'raised');
});

test('redrawing the artwork is not a second fee', async () => {
  // Gaurav said one fixed price, so a second kit version is not a second
  // charge. Counted from the lines that exist rather than a flag on the
  // account, because a flag is a thing somebody can edit.
  const { app, store } = seed();
  await draftKit(app);
  await approveKit(app, 1);
  assert.equal(setupLines(store).length, 1);

  const second = await call(app, 'POST', `/api/partners/${ref}/brand`, {
    as: 'admin', body: { brand_name: 'Coastal Clear II' },
  });
  assert.equal(second.status, 201);
  await call(app, 'POST', `/api/partners/${ref}/brand/2`, {
    as: 'admin',
    body: {
      logo_file_id: 'f-logo', logo_reversed_file_id: 'f-logo-rev',
      artwork_file_id: 'f-art', dieline_file_id: 'f-dieline',
      approver_name: 'Ms. Coastal Owner', rights_declared_at: '2026-12-05',
      colours: [{ name: 'Coastal blue', pantone: '2935 C' }],
      support_contact: '+91 90000 11111',
    },
  });
  await approveKit(app, 2);

  assert.equal(setupLines(store).length, 1, 'still one fee, after a second version');
});

test('the partner approving their own kit is charged once, not every time', async () => {
  // The common path, and the one that was wrong: the partner approves the
  // sample, and the partner holds nothing in the money area. Asked whether
  // a fee had already been raised *through their own scope*, the portal
  // heard "no" every time and would have charged ₹5,000 on every version.
  const { app, store } = seed();
  await draftKit(app);
  await approveKit(app, 1);

  await call(app, 'POST', `/api/partners/${ref}/brand`, {
    as: 'admin', body: { brand_name: 'Coastal Clear II' },
  });
  await call(app, 'POST', `/api/partners/${ref}/brand/2`, {
    as: 'admin',
    body: {
      logo_file_id: 'f-logo', logo_reversed_file_id: 'f-logo-rev',
      artwork_file_id: 'f-art', dieline_file_id: 'f-dieline',
      approver_name: 'Ms. Coastal Owner', rights_declared_at: '2026-12-05',
      colours: [{ name: 'Coastal blue', pantone: '2935 C' }],
      support_contact: '+91 90000 11111',
    },
  });
  for (const to of ['prepress', 'proof', 'sample', 'approved']) {
    if (to === 'proof') {
      await call(app, 'POST', `/api/partners/${ref}/brand/2`, {
        as: 'admin', body: { prepress_note: 'Passed.' },
      });
    }
    if (to === 'sample') {
      await call(app, 'POST', `/api/partners/${ref}/brand/2`, {
        as: 'admin', body: { proof_file_id: 'f-proof' },
      });
    }
    if (to === 'approved') {
      await call(app, 'POST', `/api/partners/${ref}/brand/2`, {
        as: 'admin', body: { sample_photo_file_id: 'f-shot' },
      });
      // This one by the partner, which is who really does it.
      await call(app, 'POST', `/api/partners/${ref}/brand/2/state`, {
        as: 'partnerA', body: { to },
      });
      continue;
    }
    await call(app, 'POST', `/api/partners/${ref}/brand/2/state`, { as: 'admin', body: { to } });
  }

  assert.equal(setupLines(store).length, 1, 'charged once, by whoever approved it');
});

test('a distributor approving nothing is charged nothing', async () => {
  // Dentique takes our box with our brand on it, so there is no template to
  // pay for. It holds no kit at all, which is the point.
  const { app, store } = seed();
  await draftKit(app);
  await approveKit(app);

  const theirs = setupLines(store).filter((l) => l.partner_id === 'p-dentique');
  assert.equal(theirs.length, 0);
});
