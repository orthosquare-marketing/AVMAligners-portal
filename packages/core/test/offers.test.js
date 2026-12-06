// Offers: a discount the portal applies by itself.
//
// Gaurav, 06-12-2026: "if there are clear offers going on, on our portal...
// then that discount can be automatically added", with the offers themselves
// "configured by marketing team". And, separately, no standing quantity
// tiers: "bulk order deserves some additional discount but that should be
// negotiated directly by program manager."
//
// Most of these are about the ways an offer could take money off that nobody
// intended: two offers adding together, an offer taking a rate below nothing,
// one that never ends, a negotiated rate quietly overriding a better offer.

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  OFFER_KINDS, offerIsSound, offerCovers, offerTakesOff, bestOffer, priceBlock,
} from '../src/index.js';

const live = (over = {}) => ({
  ref: 'OF-2026-001',
  name: 'December push',
  state: 'live',
  kind: 'percent',
  percent: 10,
  runs_from: new Date('2026-12-01'),
  runs_to: new Date('2026-12-31'),
  min_quantity: null,
  partner_ids: [],
  customer_types: [],
  box_levels: [],
  products: [],
  ...over,
});

const sale = (over = {}) => ({
  partnerId: 'p-coastal',
  customerType: 'distributor',
  boxLevel: null,
  product: 'aligner',
  quantity: 100,
  on: new Date('2026-12-10'),
  ratePaise: 70000,
  ...over,
});

const LIST = {
  name: 'Distributor full 2026',
  rates: [{ product: 'aligner', rate_paise: 70000, slabs: [] }],
};

test('an offer takes money off one of two ways', () => {
  assert.deepEqual(OFFER_KINDS, ['percent', 'per_unit']);
});

// --- what may be published -------------------------------------------------

test('an offer has to end', () => {
  // The one thing everybody forgets is to turn a discount off, so a missing
  // end date is refused rather than treated as "runs for ever".
  const no = offerIsSound(live({ runs_to: null }));
  assert.equal(no.ok, false);
  assert.match(no.reason, /needs a date it ends/);
});

test('an offer cannot end before it starts', () => {
  const no = offerIsSound(live({ runs_to: new Date('2026-11-01') }));
  assert.equal(no.ok, false);
  assert.match(no.reason, /end before it starts/);
});

test('a percentage above fifty is refused as a typing mistake', () => {
  // Not a commercial rule. 95% is somebody who meant 9.5, and the portal
  // should not publish it.
  assert.equal(offerIsSound(live({ percent: 95 })).ok, false);
  assert.equal(offerIsSound(live({ percent: 0 })).ok, false);
  assert.equal(offerIsSound(live({ percent: 50 })).ok, true);
});

test('an amount offer takes off whole paise above nothing', () => {
  const o = (off) => offerIsSound(live({ kind: 'per_unit', percent: null, off_paise: off }));
  assert.equal(o(5000).ok, true);
  assert.equal(o(0).ok, false);
  assert.equal(o(-100).ok, false);
  assert.equal(o(50.5).ok, false);
});

test('an offer naming a way of trading or a box way that does not exist is refused', () => {
  assert.equal(offerIsSound(live({ customer_types: ['channel_partner'] })).ok, false);
  assert.equal(offerIsSound(live({ box_levels: ['gold'] })).ok, false);
  assert.equal(offerIsSound(live({ customer_types: ['oem'], box_levels: ['printed'] })).ok, true);
});

// --- who it covers ---------------------------------------------------------

test('an empty list means everybody', () => {
  // An offer for the whole book is the ordinary kind. Making somebody list
  // every partner would be a list that goes stale the next time an account
  // is opened.
  assert.equal(offerCovers(live(), sale()), true);
});

test('a draft offer covers nobody', () => {
  assert.equal(offerCovers(live({ state: 'draft' }), sale()), false);
  assert.equal(offerCovers(live({ state: 'ended' }), sale()), false);
});

test('the dates are inclusive at both ends', () => {
  assert.equal(offerCovers(live(), sale({ on: new Date('2026-12-01') })), true, 'the first day');
  // "to the 31st" is all of the 31st, which is what anybody reading the
  // dates would expect.
  assert.equal(offerCovers(live(), sale({ on: new Date('2026-12-31T18:00:00') })), true);
  assert.equal(offerCovers(live(), sale({ on: new Date('2026-11-30') })), false);
  assert.equal(offerCovers(live(), sale({ on: new Date('2027-01-01') })), false);
});

test('each narrowing field narrows', () => {
  assert.equal(offerCovers(live({ partner_ids: ['p-other'] }), sale()), false);
  assert.equal(offerCovers(live({ partner_ids: ['p-coastal'] }), sale()), true);
  assert.equal(offerCovers(live({ customer_types: ['oem'] }), sale()), false);
  assert.equal(offerCovers(live({ box_levels: ['printed'] }), sale()), false);
  assert.equal(offerCovers(live({ products: ['retainer'] }), sale()), false);
  assert.equal(offerCovers(live({ min_quantity: 500 }), sale({ quantity: 100 })), false);
  assert.equal(offerCovers(live({ min_quantity: 100 }), sale({ quantity: 100 })), true);
});

// --- what it takes off -----------------------------------------------------

test('a percentage is rounded to the rupee', () => {
  // A price list quotes whole rupees, and a rate of ₹664.37 is a figure
  // nobody can read down a telephone line.
  assert.equal(offerTakesOff(live({ percent: 5 }), 70000), 3500);
  assert.equal(offerTakesOff(live({ percent: 7.5 }), 70000), 5300, '₹52.50 → ₹53');
});

test('two offers do not add together — the better one wins', () => {
  // Nobody decided that they stack, and stacking is how a margin disappears
  // quietly. The other offer is simply not applied.
  const small = live({ ref: 'OF-1', name: 'Five off', percent: 5 });
  const big = live({ ref: 'OF-2', name: 'Fifteen off', percent: 15 });
  const best = bestOffer([small, big], sale());
  assert.equal(best.offer.ref, 'OF-2');
  assert.equal(best.off_paise, 10500);
  assert.equal(best.rate_paise, 59500);
});

test('an offer bigger than the rate makes it nothing, never a credit', () => {
  // A negative line on an invoice is a refund wearing a sale's clothes.
  const huge = live({ kind: 'per_unit', percent: null, off_paise: 200000 });
  const best = bestOffer([huge], sale());
  assert.equal(best.rate_paise, 0);
  assert.equal(best.off_paise, 70000);
});

test('no covering offer is no offer at all', () => {
  assert.equal(bestOffer([], sale()), null);
  assert.equal(bestOffer([live({ state: 'draft' })], sale()), null);
});

// --- on a sale -------------------------------------------------------------

test('a block sale picks the offer up on its own', () => {
  const out = priceBlock({
    priceList: LIST, quantity: 100, offers: [live()],
    partnerId: 'p-coastal', customerType: 'distributor', on: new Date('2026-12-10'),
  });
  assert.equal(out.ok, true);
  assert.equal(out.source, 'offer');
  assert.equal(out.rate_paise, 63000, '₹630, ten per cent off ₹700');
  assert.equal(out.list_rate_paise, 70000, 'and the list rate is still on the line');
  assert.equal(out.offer.ref, 'OF-2026-001');
  assert.equal(out.offer.off_paise, 7000);
  // GST follows the money that changes hands.
  assert.equal(out.gross_paise, 6300000);
  assert.equal(out.tax_paise, 1134000);
});

test('with no offer running, nothing changes', () => {
  const out = priceBlock({ priceList: LIST, quantity: 100, offers: [] });
  assert.equal(out.source, 'list');
  assert.equal(out.rate_paise, 70000);
  assert.equal(out.offer, null);
});

test('a negotiated rate below the offer is taken, and the offer is not mentioned', () => {
  const out = priceBlock({
    priceList: LIST, quantity: 100, offers: [live()],
    partnerId: 'p-coastal', customerType: 'distributor', on: new Date('2026-12-10'),
    negotiated_paise: 60000, reason: 'agreed with the program head for the quarter',
  });
  assert.equal(out.source, 'negotiated');
  assert.equal(out.rate_paise, 60000);
  // Saying "offer X, not used" on an invoice only invites an argument.
  assert.equal(out.offer, null);
});

test('a negotiated rate worse than the offer does not cost the partner the offer', () => {
  // The one outcome nobody intended: a partner who negotiated a deal paying
  // *more* than everybody else because somebody typed their agreed rate
  // after an offer started.
  const out = priceBlock({
    priceList: LIST, quantity: 100, offers: [live()],
    partnerId: 'p-coastal', customerType: 'distributor', on: new Date('2026-12-10'),
    negotiated_paise: 68000, reason: 'agreed with the program head in November',
  });
  assert.equal(out.ok, true);
  assert.equal(out.source, 'offer');
  assert.equal(out.rate_paise, 63000);
  assert.match(out.note, /better than the rate agreed/);
});

test('a rate above the list is still refused, offer or no offer', () => {
  const out = priceBlock({
    priceList: LIST, quantity: 100, offers: [live()],
    negotiated_paise: 90000, reason: 'somebody typed this wrongly',
  });
  assert.equal(out.ok, false);
  assert.match(out.reason, /cannot be higher/);
});
