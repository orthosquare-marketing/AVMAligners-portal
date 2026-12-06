// Putting every product on every price list.
//
// Written 06-12-2026, on looking at the live portal after the OEM split and
// finding the distributor lists still carrying one rate — the aligner — while
// the OEM lists carried eleven.
//
// That asymmetry was mine. The OEM lists went through the box-way split,
// which fills in a product the old list never had; the distributor lists did
// not go through anything, because nothing needed splitting. So on the hosted
// portal a treatment plan, a retainer or a refinement could be sold to an OEM
// partner and not to a distributor, and the only sign of it would be a sale
// refused with "treatment_plan is not on price list Distributor — full supply
// 2026" long after anybody remembered why.
//
//     node scripts/fill-price-list-products.mjs --check
//     node scripts/fill-price-list-products.mjs
//
// It adds a missing product at UNPRICED_PAISE — ₹1, which the screen calls
// "Not priced yet" — and changes no rate that already exists. Gaurav asked
// for the placeholder himself: "you can add these missing services with one
// rupee value." A migration is not the place to decide a price, and ₹1 is
// absurd on its face in a way that ₹18,500 an aligner was not.
//
// A live list is never edited, and this edits live lists. That is deliberate
// and it is the narrow exception: adding a product nobody could sell changes
// no price anybody has been charged, and the alternative — superseding ten
// live lists to add a row of placeholders — would throw away the in-force
// dates that invoices already point at.

import mongoose from 'mongoose';

import { ALL_RECORDS } from '@avm/schema';
import { PRODUCT_KEYS, UNPRICED_PAISE } from '@avm/core';

const check = process.argv.includes('--check');

const url = process.env.MONGO_URL;
if (!url) {
  console.error('MONGO_URL is not set. Nothing was changed.');
  process.exit(1);
}

await mongoose.connect(url);
const raw = mongoose.connection.collection('price_lists');

const lists = await raw.find({ state: { $in: ['live', 'draft'] } }).toArray();
if (!lists.length) {
  console.log('No live or draft price lists. Nothing to do.');
  await mongoose.disconnect();
  process.exit(0);
}

const plan = [];
for (const list of lists) {
  const have = new Set((list.rates ?? []).map((r) => r?.product));
  const missing = PRODUCT_KEYS.filter((p) => !have.has(p));
  if (!missing.length) continue;
  plan.push({ list, missing });
}

if (!plan.length) {
  console.log(`${lists.length} list(s), every one of them carrying all ${PRODUCT_KEYS.length} products.`);
  await mongoose.disconnect();
  process.exit(0);
}

console.log(`${plan.length} of ${lists.length} list(s) are missing products:\n`);
for (const row of plan) {
  console.log(`  ${String(row.list.name).padEnd(44)} ${row.missing.length} missing: ${row.missing.join(', ')}`);
}

if (check) {
  console.log('\n--check: nothing was changed.');
  await mongoose.disconnect();
  process.exit(0);
}

let filled = 0;
for (const row of plan) {
  await raw.updateOne({ _id: row.list._id }, {
    $push: {
      rates: {
        $each: row.missing.map((product) => ({
          product, rate_paise: UNPRICED_PAISE, slabs: [],
        })),
      },
    },
    $set: { updated_at: new Date(), updated_by: 'migration' },
  });
  filled += 1;
}

console.log(`\n${filled} list(s) filled in. No rate that already existed was touched.`);

// Read every one back through the model, which is what the portal does.
const bad = [];
for (const row of plan) {
  const doc = await ALL_RECORDS.PriceList.findById(row.list._id);
  if (!doc) { bad.push(`${row.list.name}: gone`); continue; }
  const err = doc.validateSync();
  if (err) { bad.push(`${row.list.name}: ${err.message}`); continue; }
  const have = new Set((doc.rates ?? []).map((r) => r?.product));
  const still = PRODUCT_KEYS.filter((p) => !have.has(p));
  if (still.length) bad.push(`${row.list.name}: still missing ${still.join(', ')}`);
}
console.log(bad.length
  ? `\nNOT RIGHT YET:\n  ${bad.join('\n  ')}`
  : `All of them validate, and carry all ${PRODUCT_KEYS.length} products.`);

await mongoose.disconnect();
process.exit(bad.length ? 1 : 0);
