// The tax codes, and the toggle on what may be invoiced.
//
// Both written on 07-12-2026 at Gaurav's instruction: put the e-invoicing
// items in now, show them to the CA, confirm, and only then go live. So the
// thing this file mostly guards is that *nothing has gone live on my reading
// of a tax schedule*. I am not a tax adviser, and a wrong GST rate does not
// fail loudly — it mis-bills every invoice, quietly, correctly formatted, for
// as long as nobody checks.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  TAX_CODES, TAX_UNCONFIRMED, TAX_MISSING, TAX_DISPUTED,
  DEFAULT_TAX_RATE, taxRateFor, taxCodeFor,
  PRODUCTS, PRODUCTS_SELLABLE, ALWAYS_SELLABLE,
  isSellable, sellableProducts, mayToggleProduct,
} from '../src/constants.js';
import { priceBlock } from '../src/rules/pricing.js';

test('every product the portal sells has a code and a rate', () => {
  assert.deepEqual(TAX_MISSING, [],
    'a product with no HSN or SAC code is an invoice line that cannot legally be raised');
  for (const [key, t] of Object.entries(TAX_CODES)) {
    assert.ok(['hsn', 'sac'].includes(t.kind), `${key}: a line names one or the other`);
    assert.match(t.code, /^\d{4,6}$/, `${key}: ${t.code} is not a code`);
    assert.ok(Number.isInteger(t.rate) && t.rate >= 0 && t.rate <= 28, `${key}: ${t.rate}`);
    assert.ok(t.note?.length > 10, `${key}: say what the CA is being asked to confirm`);
  }
});

test('not one code or rate is confirmed, and the portal says so', () => {
  // This test is meant to fail the day the CA signs off, so that turning a
  // row on is a deliberate act with a test change beside it.
  assert.deepEqual(TAX_UNCONFIRMED.sort(), Object.keys(TAX_CODES).sort(),
    'if a row is now confirmed, move its rate to its proposed_rate and update this');
});

test('the portal bills what it believes, and believes one thing', () => {
  // The two fields existed so that an unconfirmed reading of mine could be
  // written down without billing anything on it. Gaurav settled it on
  // 07-12-2026 — "GST you apply as per your understanding, we will correct
  // them later" — so the proposal became the rate, and nothing should now
  // differ between them: a portal that bills one figure and believes another
  // is a portal nobody can reconcile.
  assert.deepEqual(TAX_DISPUTED, [],
    'a row bills at one rate while this file says it should be another');

  // The aligner is the figure that matters: it is nearly all of the revenue,
  // and 9021 is a concessional heading. Still unconfirmed by the CA.
  assert.equal(TAX_CODES.aligner.rate, 5);
  assert.notEqual(TAX_CODES.aligner.rate, DEFAULT_TAX_RATE,
    'an aligner is being taxed like a scanner again');
  assert.equal(TAX_CODES.scanner.rate, DEFAULT_TAX_RATE);
});

test('an invoice line carries the code and the rate of its own product', () => {
  // Before this, pricing.js had a bare `tax_rate = 18` default parameter and
  // no code at all: a scanner and an aligner came out identical, and neither
  // line named a heading.
  assert.equal(taxRateFor('scanner'), TAX_CODES.scanner.rate);
  assert.equal(taxCodeFor('scanner'), '9018');
  assert.equal(taxCodeFor('aligner'), '9021');
  assert.notEqual(taxCodeFor('aligner'), taxCodeFor('scanner'),
    'goods under two headings must not share one code');
  assert.equal(taxCodeFor('training')?.length, 6, 'a service carries a six-digit SAC');
  // A product nobody has coded falls back rather than throwing on a screen.
  assert.equal(taxRateFor('not_a_product'), DEFAULT_TAX_RATE);
  assert.equal(taxCodeFor('not_a_product'), null);
});

test('the code reaches the invoice line itself', () => {
  const priceList = {
    name: 'Distributor 2026-12',
    rates: [{ product: 'aligner', rate_paise: 70000, slabs: [] }],
  };
  const out = priceBlock({ priceList, product: 'aligner', quantity: 10 });
  assert.ok(out.ok, out.error);
  assert.equal(out.tax_code, '9021');
  assert.equal(out.tax_rate, 5);
  // And the arithmetic still uses that rate, rather than the rate being a
  // label printed beside a figure worked out some other way.
  assert.equal(out.tax_paise, Math.round(out.gross_paise * 0.05));
});

// --- the toggle -----------------------------------------------------------

test('every product has a switch, and the aligner\'s cannot be thrown', () => {
  for (const key of Object.keys(PRODUCTS)) {
    assert.equal(typeof PRODUCTS_SELLABLE[key], 'boolean', `${key} has no switch`);
  }
  assert.deepEqual(ALWAYS_SELLABLE, ['aligner']);
  // A toggle able to switch the business off is a toggle somebody switches
  // off by accident at five o'clock.
  assert.ok(isSellable('aligner', { aligner: false }));
});

test('a switch can be thrown from the master without a deployment', () => {
  assert.ok(!isSellable('scanner'), 'the scanner ships off: it has no price of its own yet');
  assert.ok(isSellable('scanner', { scanner: true }), 'Accounts must be able to turn it on');
  assert.ok(!isSellable('training', { training: false }));
  // And the list the invoice screen offers follows the same answer, in the
  // products master's own order rather than an order of its own.
  const on = sellableProducts({ scanner: true });
  assert.ok(on.includes('scanner'));
  assert.deepEqual(on, Object.keys(PRODUCTS).filter((k) => on.includes(k)));
  assert.ok(!sellableProducts().includes('scanner'));
});

test('something that is not a product cannot be switched on', () => {
  assert.ok(!isSellable('not_a_product', { not_a_product: true }),
    'an override must not invent a product');
});

test('only the products master\'s owners may throw a switch', () => {
  for (const role of ['accounts', 'admin', 'super_admin']) {
    assert.ok(mayToggleProduct(role), `${role} should be able to`);
  }
  for (const role of ['marketing', 'management', 'partner', 'dentist', 'sales_program_head']) {
    assert.ok(!mayToggleProduct(role), `${role} should not be able to`);
  }
});
