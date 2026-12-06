// What a partner pays us for carrying their own brand.
//
// Gaurav's numbers, 06-12-2026: ₹5,000 once for the template work, ₹100 on
// every custom-branded box. These hold the two halves to the one rule that
// decides whose name goes on a box, because the charge and the printing are
// the same fact seen from two sides — the day they disagree, somebody is
// billed for a plain box or sent a printed one for nothing.

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  BRANDING_CHARGES, BRANDING_PRODUCTS,
  chargesFor, setupFeeDue, perBoxCharge, perBoxLine, setupLine,
} from '../src/index.js';
import * as core from '../src/index.js';

const distributor = { engagements: [{ kind: 'distributor' }] };
const plain = { engagements: [{ kind: 'oem', box_level: 'plain' }] };
const printed = { engagements: [{ kind: 'oem', box_level: 'printed' }] };
const custom = { engagements: [{ kind: 'oem', box_level: 'custom' }] };

test('the two charges are the figures Gaurav gave', () => {
  assert.equal(BRANDING_CHARGES.custom.setup_paise, 500000, '₹5,000');
  assert.equal(BRANDING_CHARGES.custom.per_box_paise, 10000, '₹100');
});

test('only a custom box carries a charge', () => {
  // His wording: of the three ways it was the third — "customised branding,
  // and for that we'll be charging him some additional amount". A printed
  // box is our own white box with their words on it and he has put no price
  // on it, so it has none here rather than an invented one.
  assert.equal(chargesFor(plain).setup_paise, 0);
  assert.equal(chargesFor(plain).per_box_paise, 0);
  assert.equal(chargesFor(printed).setup_paise, 0);
  assert.equal(chargesFor(printed).per_box_paise, 0);
  assert.equal(chargesFor(distributor).per_box_paise, 0);
});

test('a distributor is never charged for branding', () => {
  assert.equal(setupFeeDue(distributor), false);
  assert.equal(perBoxCharge(distributor, {}, 'standard'), 0);
  assert.equal(setupLine(distributor), null);
  assert.equal(perBoxLine(distributor, {}, 'standard'), null);
});

test('the template fee is charged once and not again', () => {
  assert.equal(setupFeeDue(custom, false), true);
  assert.equal(setupFeeDue(custom, true), false, 'a second kit version is not a second fee');

  const line = setupLine(custom, false);
  assert.equal(line.product, BRANDING_PRODUCTS.setup);
  assert.equal(line.amount_paise, 500000);
  assert.equal(setupLine(custom, true), null);
});

test('a custom box is charged and a pouch is not', () => {
  // Branding is a property of the standard box alone, so a pouch and a
  // starter kit go out plain for everybody — and nothing goes on a bill for
  // a brand that was never printed.
  assert.equal(perBoxCharge(custom, {}, 'standard'), 10000);
  assert.equal(perBoxCharge(custom, {}, 'pouch'), 0);
  assert.equal(perBoxCharge(custom, {}, 'kit'), 0);
  assert.equal(perBoxLine(custom, {}, 'pouch'), null);

  const line = perBoxLine(custom, {}, 'standard');
  assert.equal(line.product, BRANDING_PRODUCTS.per_box);
  assert.equal(line.quantity, 1);
  assert.equal(line.amount_paise, 10000);
});

test('on an account that trades both ways, the chair decides what is charged', () => {
  // The case the whole engagements model exists for. One firm, our brand on
  // some of its chairs and its own on the rest: charging the account's level
  // across all of them would bill ₹100 for boxes that went out as ours.
  const both = {
    engagements: [{ kind: 'distributor' }, { kind: 'oem', box_level: 'custom' }],
  };
  assert.equal(perBoxCharge(both, { engagement: 'distributor' }, 'standard'), 0);
  assert.equal(perBoxCharge(both, { engagement: 'oem' }, 'standard'), 10000);
  // A chair that says nothing: nothing was printed, so nothing is charged.
  // Production refuses such a box long before this, which is where that
  // refusal belongs — a bill is not a safety guard and must not act as one.
  assert.equal(perBoxCharge(both, { engagement: null }, 'standard'), 0);
});

test('an OEM with no box way set is charged nothing', () => {
  // It is treated as plain everywhere else, for the same reason: the
  // expensive mistake is printing something nobody chose, and billing for
  // it is the same mistake with a number on it.
  const vague = { engagements: [{ kind: 'oem' }] };
  assert.equal(perBoxCharge(vague, {}, 'standard'), 0);
  assert.equal(setupFeeDue(vague), false);
});

// --- which lines must name a price list -----------------------------------
//
// This requirement used to be on the register itself, where it applied to
// every line. The branding charges come off no list, so it moved into a rule
// that can say which lines it applies to — and these hold it there, because
// a rule nobody checks is a requirement that quietly stopped existing.

test('an aligner line has to name the price list it was billed off', () => {
  const { lineIsSound, ALIGNER } = core;
  const no = lineIsSound({ product: ALIGNER, price_list_id: null });
  assert.equal(no.ok, false);
  assert.match(no.reason, /price list/);
  assert.equal(lineIsSound({ product: ALIGNER, price_list_id: 'pl-1' }).ok, true);
});

test('a fixed charge must not name one', () => {
  const { lineIsSound } = core;
  assert.equal(lineIsSound({ product: BRANDING_PRODUCTS.setup }).ok, true);
  assert.equal(lineIsSound({ product: BRANDING_PRODUCTS.per_box }).ok, true);

  // Naming a list on one would be pointing at a document that has never
  // carried the figure — which is worse than naming nothing, because it
  // reads as evidence.
  const no = lineIsSound({ product: BRANDING_PRODUCTS.setup, price_list_id: 'pl-1' });
  assert.equal(no.ok, false);
  assert.match(no.reason, /fixed figure/);
});
