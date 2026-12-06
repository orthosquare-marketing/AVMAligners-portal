// Who pays the courier.
//
// Gaurav, 06-12-2026. Asked who bears the freight he said we do, then "that
// has to have some minimum value, like 5000 rupees", and below it the partner
// pays "actual courier cost".
//
// The interesting half is the refusals. "Actual cost" is not known when the
// box is handed over, so a rule that produced a figure anyway would be
// putting an invented number on a partner's bill — which is the shape of
// every expensive fault in this portal so far.

import test from 'node:test';
import assert from 'node:assert/strict';

import { freightFor, freightLine, SETTINGS } from '../src/index.js';

const RS = (n) => n * 100;

test('the threshold is the figure he gave', () => {
  assert.equal(SETTINGS.freight_borne_by_us_above_paise, RS(5000));
});

test('we bear it at ₹5,000 and above, and the parcel goes prepaid', () => {
  for (const value of [RS(5000), RS(5001), RS(90000)]) {
    const r = freightFor(value);
    assert.equal(r.borne_by, 'us', `₹${value / 100}`);
    assert.equal(r.prepaid, true);
    assert.equal(r.charge_paise, 0);
  }
});

test('at a rupee below the threshold it is the partner, and prepaid still', () => {
  // "or is ₹5,000 the minimum order?" — no: below it the partner pays, and
  // the parcel still goes prepaid rather than cash on delivery, because the
  // cost is recovered on their invoice and not from the courier's runner.
  const r = freightFor(RS(4999));
  assert.equal(r.borne_by, 'partner');
  assert.equal(r.prepaid, true);
  // And no figure, because at this moment nobody knows it.
  assert.equal(r.charge_paise, null);
});

test('a consignment with no value is not sorted into either half', () => {
  for (const bad of [null, undefined, NaN, -1, '5000']) {
    const r = freightFor(bad);
    assert.equal(r.ok, false, String(bad));
    assert.match(r.reason, /no value on it/);
  }
});

// --- charging it on -------------------------------------------------------

test('nothing is charged on a consignment we bear', () => {
  const r = freightLine({ valuePaise: RS(9000), charge_paise: 12000, consignmentRef: 'CN-000101' });
  assert.equal(r.ok, true);
  assert.equal(r.line, undefined, 'we pay it, so there is no line');
});

test('the partner is charged what the courier actually billed', () => {
  const r = freightLine({ valuePaise: RS(1200), charge_paise: 14500, consignmentRef: 'CN-000101' });
  assert.equal(r.ok, true);
  assert.equal(r.line.product, 'freight');
  assert.equal(r.line.amount_paise, 14500, '₹145, exactly what the courier charged');
  assert.equal(r.line.quantity, 1);
  // Off no price list: it is the courier's figure, not a rate we set. The
  // register's own rule (lineIsSound) is what holds that distinction.
  assert.equal(r.line.price_list_id, null);
  assert.match(r.line.description, /CN-000101/);
});

test('with no courier bill yet, it refuses rather than estimating', () => {
  // The whole point. An estimate on a partner's invoice is a figure they
  // cannot check and we cannot defend — and the courier's bill arrives days
  // after the parcel does.
  const r = freightLine({ valuePaise: RS(1200), charge_paise: null, consignmentRef: 'CN-1' });
  assert.equal(r.ok, false);
  assert.match(r.reason, /has not billed this consignment yet/);
});

test('a nonsense charge is refused', () => {
  for (const bad of [0, -500, 12.5, '145']) {
    const r = freightLine({ valuePaise: RS(1200), charge_paise: bad, consignmentRef: 'CN-1' });
    assert.equal(r.ok, false, String(bad));
  }
});

test('a consignment with no value cannot be charged either', () => {
  const r = freightLine({ valuePaise: null, charge_paise: 14500, consignmentRef: 'CN-1' });
  assert.equal(r.ok, false);
  assert.match(r.reason, /no value on it/);
});
