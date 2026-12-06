// Splitting the OEM price lists by box way.
//
// Written 06-12-2026, with Gaurav's OEM premium: a plain white box is 10%
// over the distributor rate, a printed one 15%, and a custom one the printed
// rate again — its branding is charged separately.
//
// The lists already on the hosted database say `customer_type: 'oem'` and
// name no box way, because until today there was only one OEM list per supply
// type. The till now looks for the list matching the account's own box way,
// so those lists match nothing and **every sale to an OEM partner would be
// refused** with "there is no live price list". That is the same shape as the
// `channel_partner` fault found earlier the same day: a query that stopped
// matching rows nobody had changed, discovered at the till.
//
//     node scripts/oem-box-prices.mjs --check    # say what would change
//     node scripts/oem-box-prices.mjs            # change it
//
// What it does:
//
// - For each OEM list with no box way, writes three lists in its place, one
//   per box way, at the premium over the **distributor** rate for the same
//   supply type — read from the live distributor list rather than assumed, so
//   the day the base rate moves this still derives from it.
// - Every other product keeps exactly what the old list had, including the
//   ₹1 placeholders for what Gaurav has not priced.
// - The old list is superseded rather than deleted, and the new ones name it,
//   so an invoice raised off it last week can still be explained.
//
// Running it twice is harmless: a list that already names a box way is
// skipped, and so is one whose three replacements exist.

import mongoose from 'mongoose';

import { ALL_RECORDS } from '@avm/schema';
import {
  ALIGNER, BOX_LEVELS, OEM_PREMIUM, listIsSound, PRODUCT_KEYS, UNPRICED_PAISE,
} from '@avm/core';

const check = process.argv.includes('--check');

const url = process.env.MONGO_URL;
if (!url) {
  console.error('MONGO_URL is not set. Nothing was changed.');
  process.exit(1);
}

await mongoose.connect(url);

const raw = mongoose.connection.collection('price_lists');

/** The distributor rate for an aligner on this supply type, in paise. */
async function baseRate(supply) {
  const list = await raw.findOne({
    customer_type: 'distributor', supply_type: supply, state: 'live',
  });
  const rate = (list?.rates ?? []).find((r) => r?.product === ALIGNER);
  return rate?.rate_paise ?? null;
}

const WORD = { plain: 'plain box', printed: 'printed box', custom: 'custom box' };

const stale = await raw.find({
  customer_type: 'oem',
  $or: [{ box_level: null }, { box_level: { $exists: false } }],
  state: { $in: ['live', 'draft'] },
}).toArray();

if (!stale.length) {
  console.log('No OEM price list is missing its box way. Nothing to do.');
  await mongoose.disconnect();
  process.exit(0);
}

console.log(`${stale.length} OEM price list(s) with no box way:\n`);

const plan = [];
for (const list of stale) {
  const base = await baseRate(list.supply_type);
  if (!base) {
    console.log(`  ${list.name}: no live distributor list for ${list.supply_type} supply — SKIPPED.`);
    console.log('    An OEM premium is a percentage over the distributor rate, and there is');
    console.log('    nothing here to take a percentage of. Publish the distributor list first.');
    continue;
  }

  // What the old list charged for everything that is not an aligner, kept
  // exactly as it was. A migration is not the place to decide a price.
  const others = (list.rates ?? []).filter((r) => r?.product !== ALIGNER);
  const missing = PRODUCT_KEYS.filter(
    (p) => p !== ALIGNER && !others.some((r) => r.product === p),
  );

  for (const level of BOX_LEVELS) {
    const rate = Math.round((base * (1 + OEM_PREMIUM[level])) / 100) * 100;
    const already = await raw.findOne({
      customer_type: 'oem', supply_type: list.supply_type, box_level: level,
      state: { $in: ['live', 'draft'] },
    });
    if (already) {
      console.log(`  ${list.supply_type} / ${level}: ${already.name} already exists — skipped.`);
      continue;
    }

    const next = {
      name: `OEM ${WORD[level]} — ${list.supply_type} supply ${new Date().getFullYear()}`,
      customer_type: 'oem',
      supply_type: list.supply_type,
      box_level: level,
      in_force_from: list.in_force_from ?? new Date(),
      rates: [
        { product: ALIGNER, rate_paise: rate, slabs: [] },
        ...others,
        // A product the old list never carried comes across at the ₹1
        // placeholder rather than being left out: a product missing from a
        // list is a product nobody can sell at all.
        ...missing.map((p) => ({ product: p, rate_paise: UNPRICED_PAISE, slabs: [] })),
      ],
      state: list.state,
      state_changed_at: new Date(),
      state_changed_by: 'migration',
      approved_by: list.approved_by ?? null,
      superseded_by: null,
      created_at: new Date(),
      created_by: 'migration',
      updated_at: new Date(),
      updated_by: 'migration',
    };

    const sound = listIsSound(next);
    if (!sound.ok) {
      console.log(`  ${next.name}: REFUSED BY THE RULES — ${sound.reason}`);
      continue;
    }

    plan.push({ from: list, next, rate });
    console.log(
      `  ${String(next.name).padEnd(46)} aligner ₹${rate / 100}`
      + `  (₹${base / 100} + ${OEM_PREMIUM[level] * 100}%)`,
    );
  }
}

if (!plan.length) {
  console.log('\nNothing to write.');
  await mongoose.disconnect();
  process.exit(0);
}

if (check) {
  console.log('\n--check: nothing was changed.');
  await mongoose.disconnect();
  process.exit(0);
}

let made = 0;
const superseded = new Set();
for (const row of plan) {
  const out = await raw.insertOne(row.next);
  made += 1;

  // The old list is superseded, not deleted: an invoice raised off it has to
  // stay explainable. It is named by the first replacement written, which is
  // the one a reader following the trail would find.
  if (!superseded.has(String(row.from._id))) {
    await raw.updateOne({ _id: row.from._id }, {
      $set: {
        state: 'superseded',
        superseded_by: String(out.insertedId),
        state_changed_at: new Date(),
        state_changed_by: 'migration',
        updated_at: new Date(),
        updated_by: 'migration',
      },
    });
    superseded.add(String(row.from._id));
  }
}

console.log(`\n${made} list(s) written, ${superseded.size} superseded.`);

// And prove it: read every new row back through the model, which is what the
// portal does. A row the schema refuses is a list nobody can edit.
const bad = [];
for (const row of plan) {
  const doc = await ALL_RECORDS.PriceList.findOne({ name: row.next.name });
  if (!doc) { bad.push(`${row.next.name}: not found after writing`); continue; }
  const err = doc.validateSync();
  if (err) bad.push(`${row.next.name}: ${err.message}`);
}
console.log(bad.length
  ? `\nSTILL REFUSED BY THE SCHEMA:\n  ${bad.join('\n  ')}`
  : 'All of them validate against the model.');

// The question this script exists to answer: can an OEM be sold to now?
for (const supply of ['full', 'phased']) {
  for (const level of BOX_LEVELS) {
    const found = await raw.findOne({
      state: 'live', customer_type: 'oem', supply_type: supply, box_level: level,
    });
    console.log(`  oem / ${supply} / ${level}: ${found ? found.name : 'NO LIVE LIST — sales refused'}`);
  }
}

await mongoose.disconnect();
process.exit(bad.length ? 1 : 0);
