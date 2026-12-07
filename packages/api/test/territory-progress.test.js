// How a territory is doing against its target, three ways.
//
// Gaurav, asked whether a rupee target counts money collected, invoices
// raised or aligners sold: "all three, I guess." They are three different
// questions — what was sold, what was billed, and what actually reached the
// bank — and a sales programme is judged on all of them.
//
// Counted from the rows that exist. The territory is a property of the
// partner account, not of the invoice, so the money is attributed through
// the accounts.

import test from 'node:test';
import assert from 'node:assert/strict';

import { portal, call, SEED } from './harness.js';

const RS = (n) => n * 100;

const seed = () => portal({
  outOfPhase: [],
  seed: {
    ...SEED,
    territories: [
      { _id: 'tr-w', name: 'West', period: '2026-Q4', target_paise: RS(4000000),
        created_at: new Date('2026-10-01'), created_by: 'u-18' },
      { _id: 'tr-s', name: 'South', period: '2026-Q4', target_paise: RS(3200000),
        created_at: new Date('2026-10-01'), created_by: 'u-18' },
    ],
    partners: [
      { _id: 'p-coastal', ref: 'CP-0001', name: 'Coastal Dental Supplies',
        customer_type: 'distributor', supply_type_default: 'full',
        territory: 'West', state: 'live',
        created_at: new Date('2026-08-01'), created_by: 'u-18' },
      { _id: 'p-northline', ref: 'CP-0004', name: 'Northline Dental',
        customer_type: 'distributor', supply_type_default: 'full',
        territory: 'South', state: 'live',
        created_at: new Date('2026-08-01'), created_by: 'u-18' },
    ],
    invoices: [
      { _id: 'inv-1', ref: 'INV-2026-0001', partner_id: 'p-coastal', state: 'sent',
        total_paise: RS(100000), tax_paise: RS(15254), paid_paise: 0,
        created_at: new Date('2026-11-01'), created_by: 'u-18' },
      { _id: 'inv-2', ref: 'INV-2026-0002', partner_id: 'p-northline', state: 'paid',
        total_paise: RS(50000), tax_paise: RS(7627), paid_paise: RS(50000),
        created_at: new Date('2026-11-02'), created_by: 'u-18' },
      // Cancelled, and so counted nowhere.
      { _id: 'inv-3', ref: 'INV-2026-0003', partner_id: 'p-coastal', state: 'cancelled',
        total_paise: RS(999999), tax_paise: 0, paid_paise: 0,
        created_at: new Date('2026-11-03'), created_by: 'u-18' },
    ],
    invoice_lines: [
      { _id: 'il-1', invoice_ref: 'INV-2026-0001', partner_id: 'p-coastal',
        product: 'aligner', quantity: 120, rate_paise: 70000, tax_rate: 18,
        tax_paise: RS(15254), amount_paise: RS(100000), release: 't' },
      { _id: 'il-2', invoice_ref: 'INV-2026-0002', partner_id: 'p-northline',
        product: 'aligner', quantity: 60, rate_paise: 70000, tax_rate: 18,
        tax_paise: RS(7627), amount_paise: RS(50000), release: 't' },
      // Not an aligner, so it is money but not a tray.
      { _id: 'il-3', invoice_ref: 'INV-2026-0001', partner_id: 'p-coastal',
        product: 'retainer', quantity: 9, rate_paise: 50000, tax_rate: 18,
        tax_paise: 0, amount_paise: 0, release: 't' },
    ],
    payments: [
      { _id: 'pay-1', partner_id: 'p-northline', receipt_ref: 'RCP-2026-0001',
        matched_to: ['INV-2026-0002'], amount_paise: RS(50000), method: 'upi',
        state: 'matched', received_at: new Date('2026-11-05'),
        created_at: new Date('2026-11-05'), created_by: 'u-18' },
      // Reversed, so the money did not arrive after all.
      { _id: 'pay-2', partner_id: 'p-coastal', receipt_ref: 'RCP-2026-0002',
        matched_to: ['INV-2026-0001'], amount_paise: RS(77000), method: 'neft',
        state: 'reversed', received_at: new Date('2026-11-06'),
        created_at: new Date('2026-11-06'), created_by: 'u-18' },
    ],
  },
});

const progress = async (app, as) => {
  const r = await call(app, 'GET', '/api/territories/progress', { as });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return Object.fromEntries((r.body.rows ?? []).map((x) => [x.name, x]));
};

test('a territory is measured three ways against its target', async () => {
  const { app } = seed();
  const by = await progress(app, 'programHead');

  assert.equal(by.West.target_paise, RS(4000000));
  assert.equal(by.West.invoiced_paise, RS(100000), 'what was billed');
  assert.equal(by.West.aligners, 120, 'what was sold');
  assert.equal(by.West.collected_paise, 0, 'what reached the bank');

  assert.equal(by.South.invoiced_paise, RS(50000));
  assert.equal(by.South.aligners, 60);
  assert.equal(by.South.collected_paise, RS(50000));
});

test('a cancelled invoice is counted nowhere', async () => {
  // ₹9,99,999 of it, so a figure that included it could not be mistaken for
  // anything else.
  const { app } = seed();
  const by = await progress(app, 'programHead');
  assert.equal(by.West.invoiced_paise, RS(100000));
  assert.equal(by.West.invoices, 1);
});

test('a reversed payment is not money collected', async () => {
  const { app } = seed();
  const by = await progress(app, 'programHead');
  assert.equal(by.West.collected_paise, 0, 'a reversed receipt was counted as collected');
});

test('only aligners count as aligners', async () => {
  // The West invoice carries nine retainers beside its 120 aligners.
  const { app } = seed();
  const by = await progress(app, 'programHead');
  assert.equal(by.West.aligners, 120);
});

test('the figures are counted, not stored', async () => {
  // Raise the money and ask again: no second copy to update, so the answer
  // moves on its own.
  const { app, store } = seed();
  const before = await progress(app, 'programHead');
  await store.insert('payments', {
    partner_id: 'p-coastal', receipt_ref: 'RCP-2026-0003',
    matched_to: ['INV-2026-0001'], amount_paise: RS(100000), method: 'upi',
    state: 'matched', received_at: new Date('2026-11-20'),
    created_at: new Date('2026-11-20'), created_by: 'u-18',
  });
  const after = await progress(app, 'programHead');
  assert.equal(before.West.collected_paise, 0);
  assert.equal(after.West.collected_paise, RS(100000));
});
