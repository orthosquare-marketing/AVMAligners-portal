// The unit we sell is one aligner.
//
// These hold the arithmetic a partner can check against the price list they
// were sent. The portal priced `aligner` at ₹18,500 until 06-12-2026 — a
// whole case wearing the name of a unit — so a hundred aligners would have
// been billed at ₹18.5 lakh instead of ₹70,000. Nothing in the suite noticed,
// because nothing in the suite knew what an aligner cost.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  ALIGNER, LIST_RATE_PAISE, rateFor, slabsAreSound, priceBlock, alignersFor,
} from '../src/index.js';
import * as core from '../src/index.js';

/** A list in the shape the portal now writes: a unit rate and two breaks. */
const LIST = {
  name: 'Distributor 2026-12',
  rates: [{
    product: ALIGNER,
    rate_paise: LIST_RATE_PAISE,
    slabs: [
      { from: 100, rate_paise: 67500 },
      { from: 500, rate_paise: 65000 },
    ],
  }],
};

test('one aligner is one arch, and two make a set', () => {
  // The whole reason the unit is what it is. A set is what the patient
  // wears at one stage; on a both-arch case that is two aligners.
  assert.equal(alignersFor({ arch: 'both', set_from: 1, set_to: 1 }), 2);
  assert.equal(alignersFor({ arch: 'upper', set_from: 1, set_to: 1 }), 1);
  assert.equal(alignersFor({ arch: 'both', set_from: 1, set_to: 20 }), 40);
  assert.equal(alignersFor({ arch: 'lower', set_from: 5, set_to: 9 }), 5);
});

test('the list price of one aligner is ₹700', () => {
  assert.equal(LIST_RATE_PAISE, 70000);
  const one = rateFor(LIST, ALIGNER, 1);
  assert.ok(one.ok);
  assert.equal(one.rate_paise, 70000);
});

test('the slab is the highest break at or below the quantity', () => {
  // What a person means by "100 and above". Nothing is interpolated: a
  // price a partner cannot work out from their own copy of the list is a
  // price they will dispute.
  for (const [quantity, rupees, from] of [
    [1, 700, 1],
    [99, 700, 1],
    [100, 675, 100],
    [499, 675, 100],
    [500, 650, 500],
    [5000, 650, 500],
  ]) {
    const r = rateFor(LIST, ALIGNER, quantity);
    assert.ok(r.ok, r.reason);
    assert.equal(r.rate_paise, rupees * 100, `${quantity} aligners`);
    assert.equal(r.from, from, `${quantity} came off the wrong slab`);
  }
});

test('a hundred aligners cost ₹67,500 and ₹70,875 with GST', () => {
  const out = priceBlock({ priceList: LIST, quantity: 100 });
  assert.ok(out.ok, out.reason);
  assert.equal(out.rate_paise, 67500);
  assert.equal(out.gross_paise, 6750000);     // ₹67,500
  // 5% — the aligner's own heading, 9021, since 07-12-2026. It was a flat
  // 18% on everything before that, which taxed an aligner like a scanner.
  assert.equal(out.tax_paise, 337500);
  assert.equal(out.total_paise, 7087500);     // ₹70,875
  assert.equal(out.source, 'slab');
  assert.equal(out.slab_from, 100);
});

test('a single aligner can be bought', () => {
  // Gaurav's own words: they order in hundreds but they can order one. A
  // minimum order hidden in the arithmetic would be a commercial decision
  // nobody took.
  const out = priceBlock({ priceList: LIST, quantity: 1 });
  assert.ok(out.ok, out.reason);
  assert.equal(out.gross_paise, 70000);
  assert.equal(out.total_paise, 73500);       // ₹735
});

test('a slab that rises with quantity is refused', () => {
  // The typo with money behind it. 100 → ₹675 and 500 → ₹695 would charge
  // the largest orders the most, and the partner who noticed would be the
  // one who had been overcharged.
  const bad = slabsAreSound({
    product: ALIGNER,
    rate_paise: 70000,
    slabs: [{ from: 100, rate_paise: 67500 }, { from: 500, rate_paise: 69500 }],
  });
  assert.equal(bad.ok, false);
  assert.match(bad.reason, /cannot cost more/);
});

test('slabs must ascend and start above one', () => {
  const descending = slabsAreSound({
    product: ALIGNER,
    rate_paise: 70000,
    slabs: [{ from: 500, rate_paise: 65000 }, { from: 100, rate_paise: 67500 }],
  });
  assert.equal(descending.ok, false);
  assert.match(descending.reason, /ascend/);

  const atOne = slabsAreSound({
    product: ALIGNER,
    rate_paise: 70000,
    slabs: [{ from: 1, rate_paise: 65000 }],
  });
  assert.equal(atOne.ok, false);
});

test('a negotiated rate overrides the slab, with a reason', () => {
  const out = priceBlock({
    priceList: LIST,
    quantity: 200,
    negotiated_paise: 64000,
    reason: 'Launch terms agreed with the program head',
  });
  assert.ok(out.ok, out.reason);
  assert.equal(out.rate_paise, 64000);
  assert.equal(out.list_rate_paise, 67500, 'the list rate is kept beside it');
  assert.equal(out.source, 'negotiated');
  assert.equal(out.gross_paise, 12800000);    // ₹1,28,000
});

test('a negotiated rate without a reason is refused', () => {
  const out = priceBlock({ priceList: LIST, quantity: 200, negotiated_paise: 64000 });
  assert.equal(out.ok, false);
  assert.match(out.reason, /reason/);
});

test('a negotiated rate above the list is refused', () => {
  // Not a negotiation. A rate worse than the list the partner was sent is
  // an error or something worse, and either way not raisable from a form.
  const out = priceBlock({
    priceList: LIST,
    quantity: 200,
    negotiated_paise: 69000,
    reason: 'they agreed to pay more, apparently',
  });
  assert.equal(out.ok, false);
  assert.match(out.reason, /cannot be higher/);
});

test('GST follows the money that changes hands', () => {
  // On the discounted figure, never the list one.
  // ₹640 against the ₹675 this quantity is priced at: a concession the
  // programme head can make on her own word. Anything past 7% is
  // Management's, and has its own tests below.
  const out = priceBlock({
    priceList: LIST,
    quantity: 100,
    negotiated_paise: 64000,
    reason: 'Opening order, approved by the program head',
  });
  assert.equal(out.gross_paise, 6400000);
  assert.equal(out.tax_paise, 320000);        // 5% of ₹64,000, not of ₹67,500
});

test('a product not on the list is a refusal, not a guess at ₹700', () => {
  const out = rateFor(LIST, 'retainer', 10);
  assert.equal(out.ok, false);
  assert.match(out.reason, /not on price list/);

  // And the list rate is not a fallback anywhere: quoting a price nobody
  // approved is worse than saying there is no price.
  const block = priceBlock({ priceList: { name: 'Empty', rates: [] }, quantity: 100 });
  assert.equal(block.ok, false);
});

test('a quantity that is not a whole number of aligners is refused', () => {
  for (const q of [0, -5, 1.5, null, undefined, '100']) {
    assert.equal(rateFor(LIST, ALIGNER, q).ok, false, `${q} was priced`);
  }
});

// --- the e-invoice gate ----------------------------------------------------
//
// Added 06-12-2026, when SETTINGS.einvoicing was decided false: e-invoicing
// is compulsory only once the billing entity's turnover crosses ₹5 crore, and
// Gaurav says this one is below it. The portal had demanded the number from
// every invoice regardless, so no invoice could be sent or paid.
//
// A setting that is off takes its guard out of use, and a guard nobody
// exercises is a guard that has quietly stopped working by the time somebody
// needs it. These hold both halves: the half that runs today, and the half
// that runs the day the setting flips.

test('with e-invoicing off, an invoice files with no number', () => {
  const { GUARDS, SETTINGS } = core;
  assert.equal(SETTINGS.einvoicing, false, 'the decision of 06-12-2026');
  assert.equal(GUARDS.einvoice_number({ einvoice_number: null }, {}).ok, true);
});

test('with e-invoicing on, the number is demanded again', () => {
  const { GUARDS } = core;
  const no = GUARDS.einvoice_number({ einvoice_number: null }, { einvoicing: true });
  assert.equal(no.ok, false);
  assert.match(no.reason, /no e-invoice number/);
  assert.equal(
    GUARDS.einvoice_number({ einvoice_number: '112026000441' }, { einvoicing: true }).ok,
    true,
  );
});

// --- what an OEM pays over a distributor -----------------------------------
//
// Gaurav, 06-12-2026: "OEM prices have to be a little bit on a higher side",
// then "10% will be higher charges for white box and 15% higher charges for
// ordinary text black and white white box. And for customization, the charges
// of the ordinary box will apply plus branding."

test('the premium is the three figures he gave', () => {
  const { OEM_PREMIUM } = core;
  assert.equal(OEM_PREMIUM.plain, 0.10);
  assert.equal(OEM_PREMIUM.printed, 0.15);
  // Custom pays the printed rate; its branding is charged separately —
  // "So custom branding is different issue."
  assert.equal(OEM_PREMIUM.custom, 0.15);

  // And what that comes to against ₹700, which is the number on the list.
  const at = (lv) => Math.round(70000 * (1 + OEM_PREMIUM[lv]) / 100);
  assert.equal(at('plain'), 770);
  assert.equal(at('printed'), 805);
  assert.equal(at('custom'), 805);
});

test('an OEM list is found by its box way and a distributor list is not', () => {
  const { priceListKeyFor } = core;
  assert.deepEqual(
    priceListKeyFor({ customer_type: 'oem', supply_type: 'full', box_level: 'printed' }),
    { customer_type: 'oem', supply_type: 'full', box_level: 'printed' },
  );

  // A distributor key must not mention the box way at all. Asking for
  // `box_level: null` asks for a field that is present and null, which no
  // list written before 06-12-2026 has — so the till would find none of them
  // and refuse every sale, the same shape as the `channel_partner` fault
  // found earlier that day.
  const d = priceListKeyFor({ customer_type: 'distributor', supply_type: 'full', box_level: 'plain' });
  assert.deepEqual(d, { customer_type: 'distributor', supply_type: 'full' });
  assert.equal('box_level' in d, false);
});

test('an OEM list has to say which box way it prices', () => {
  const { listIsSound } = core;
  const no = listIsSound({ customer_type: 'oem' });
  assert.equal(no.ok, false);
  assert.match(no.reason, /plain, printed or custom/);
  assert.equal(listIsSound({ customer_type: 'oem', box_level: 'printed' }).ok, true);
  assert.equal(listIsSound({ customer_type: 'oem', box_level: 'gold' }).ok, false);
});

test('a distributor list must not name one', () => {
  const { listIsSound } = core;
  assert.equal(listIsSound({ customer_type: 'distributor' }).ok, true);
  const no = listIsSound({ customer_type: 'distributor', box_level: 'plain' });
  assert.equal(no.ok, false);
  assert.match(no.reason, /our own box/);
});
