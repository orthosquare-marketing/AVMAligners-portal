// Moving existing accounts onto the engagements model.
//
// Written 06-12-2026, and rewritten the same day. The first version moved
// accounts onto `type: 'distributor' | 'oem'` with a `box_level` beside it.
// Gaurav's correction, a few hours later: those are not two kinds of
// partner, they are two **ways of trading**, and one firm can hold both. So
// `type` and `box_level` are gone from the partner, replaced by a list.
//
// Accounts created before that carry one of three shapes, all of which the
// schema now refuses:
//
//   type: 'channel_partner'   — the old umbrella, with a `white_label`
//                               boolean beside it saying nothing the type
//                               could say itself
//   type: 'distributor'       — from the few hours the two-type model stood
//   type: 'oem'               — likewise, with a `box_level`
//
// Those rows still *read* fine: mongoose validates on write, not on read.
// What they cannot do is be edited, because they carry fields the schema no
// longer declares and a strict model refuses to save such a document. On
// screen they show no way of trading at all, because nothing reads `type`
// any more.
//
//     node scripts/partner-engagements.mjs --check    # say what would change
//     node scripts/partner-engagements.mjs            # change it
//
// What it does, and the reasoning for each:
//
// - white label, however it was said (`white_label: true` or `type: 'oem'`)
//   → **one OEM engagement**. Its box way is whatever `box_level` already
//   holds, and `custom` where it holds nothing: the only white-label road
//   that existed before 06-12-2026 was the full-artwork one, which is what
//   any such account was actually promised.
// - anything else → **one distributor engagement**, and no box way: our
//   brand goes on their box.
//
// Nobody is given both. An account that trades both ways is a commercial
// fact somebody agreed to, not something to infer from a row — the program
// head adds the second engagement on the screen, with a reason, and the
// trail says who. A migration that guessed it would be inventing a contract.
//
// Nothing is guessed in the direction of printing something. An account that
// ends up a distributor keeps its brand kit exactly where it is rather than
// having it deleted — if the move is wrong for one of them, the kit is still
// there to go back to, and a deleted kit is not.

import mongoose from 'mongoose';

import { ALL_RECORDS } from '@avm/schema';
import { engagementsAreSound } from '@avm/core';

const check = process.argv.includes('--check');

const url = process.env.MONGO_URL;
if (!url) {
  console.error('MONGO_URL is not set. Nothing was changed.');
  process.exit(1);
}

await mongoose.connect(url);

// Read through the driver rather than the model: the rows hold fields the
// schema no longer declares, which is the whole reason this script exists.
// A model read would be fighting that.
const raw = mongoose.connection.collection('partners');
const rows = await raw.find({}).toArray();

const plan = [];
for (const p of rows) {
  // Already moved: a sound list of engagements and none of the old fields.
  const has = Array.isArray(p.engagements) && p.engagements.length > 0;
  const stale = ['type', 'box_level', 'white_label'].filter((f) => f in p);
  if (has && !stale.length) continue;

  const wasWhiteLabel = p.white_label === true || p.type === 'oem';
  const engagements = has
    ? p.engagements
    : (wasWhiteLabel
      ? [{ kind: 'oem', box_level: p.box_level ?? 'custom', since: p.created_at ?? new Date() }]
      : [{ kind: 'distributor', box_level: null, since: p.created_at ?? new Date() }]);

  // The same rule the route and the sample data check against, asked before
  // anything is written: a list this script would write and the portal would
  // then refuse is a row somebody discovers the next time they press save.
  const sound = engagementsAreSound(engagements);

  plan.push({
    ref: p.ref ?? String(p._id),
    name: p.name,
    was: [p.type ?? '(no type)', p.white_label ? 'white_label' : null, p.box_level]
      .filter(Boolean).join(' + '),
    now: engagements.map((e) => `${e.kind}${e.box_level ? ` / ${e.box_level}` : ''}`).join(' + '),
    engagements,
    writeList: !has,
    stale,
    refused: sound.ok ? null : sound.reason,
    _id: p._id,
  });
}


/**
 * And the price lists, which the first version of this script forgot.
 *
 * Found on 06-12-2026 by trying to sell one aligner on the live portal and
 * being refused: "There is no live price list for a distributor on full
 * supply, so these aligners have no price."
 *
 * The accounts had been moved to engagements; the lists had not. They still
 * said `customer_type: 'channel_partner'`, the umbrella word from before the
 * model changed, and the sale route looks for `distributor`. Nothing matched,
 * so **no aligners could be sold to anybody** — and nothing complained,
 * because `customer_type` was a free string that validated whatever it held.
 * The failure surfaced at the till.
 *
 * The old umbrella is today's distributor: those lists priced aligners in our
 * box with our brand on them. An OEM list is a different commercial document
 * and is not invented here — an OEM partner goes on being refused, in words,
 * until Accounts writes one, which is the honest answer.
 *
 * `customer_type` is now an enum on the model, so this cannot drift again.
 */
async function movePriceLists() {
  const raw = mongoose.connection.collection('price_lists');
  const stale = await raw.find({ customer_type: 'channel_partner' }).toArray();

  if (!stale.length) {
    console.log('\nPrice lists: none on the old customer type.');
    return;
  }

  console.log(`\n${stale.length} price list(s) still on the old customer type:`);
  for (const l of stale) {
    console.log(`  ${String(l.name ?? l._id).padEnd(40)} channel_partner  →  distributor  (${l.state})`);
  }

  if (check) {
    console.log('--check: nothing was changed.');
    return;
  }

  const out = await raw.updateMany(
    { customer_type: 'channel_partner' },
    { $set: { customer_type: 'distributor' } },
  );
  console.log(`${out.modifiedCount} price list(s) moved. Aligners can be sold to a distributor again.`);

  // Read back through the model, which now holds the enum.
  const bad2 = [];
  for (const l of stale) {
    const doc = await ALL_RECORDS.PriceList.findById(l._id);
    const err = doc?.validateSync();
    if (err) bad2.push(`${l.name}: ${err.message}`);
  }
  console.log(bad2.length
    ? `STILL REFUSED BY THE SCHEMA:\n  ${bad2.join('\n  ')}`
    : 'All of them validate against the model.');
}

if (!plan.length) {
  console.log(`${rows.length} accounts, all already on the engagements model.`);
  // And the lists anyway. The first version of this returned here, so the
  // run that moved the accounts reported "nothing to do" and never looked
  // at the price lists at all — which is how the lists stayed on the old
  // customer type through a deploy that was meant to fix them. The two
  // halves of one model change do not get to exit separately.
  await movePriceLists();
  await mongoose.disconnect();
  process.exit(0);
}

console.log(`${rows.length} accounts, ${plan.length} to move:\n`);
for (const row of plan) {
  console.log(`  ${String(row.ref).padEnd(10)} ${String(row.name).padEnd(26)} ${row.was || '—'}  →  ${row.now}`);
}

// A row whose new list the rules would refuse stops the whole run before
// anything is written, rather than being written and left to be found.
const unsound = plan.filter((row) => row.refused);
if (unsound.length) {
  console.log('\nNOT MOVED — the rules refuse these, so nothing was changed:');
  for (const row of unsound) console.log(`  ${row.ref}: ${row.refused}`);
  await mongoose.disconnect();
  process.exit(1);
}

if (check) {
  console.log('\n--check: nothing was changed.');
  await movePriceLists();
  await mongoose.disconnect();
  process.exit(0);
}

let moved = 0;
for (const row of plan) {
  const update = {};
  if (row.writeList) update.$set = { engagements: row.engagements };
  // The fields are gone from the schema, so they have to go from the rows
  // too — a strict model refuses to save a document carrying a field it does
  // not declare, which would leave these accounts just as uneditable.
  if (row.stale.length) {
    update.$unset = Object.fromEntries(row.stale.map((f) => [f, '']));
  }

  await raw.updateOne({ _id: row._id }, update);
  moved += 1;
}

console.log(`\n${moved} accounts moved. Every one of them can be edited again.`);

// And prove it: read them back through the model, which is what the portal
// does.
const bad = [];
for (const row of plan) {
  const doc = await ALL_RECORDS.Partner.findById(row._id);
  if (!doc) { bad.push(`${row.ref}: gone`); continue; }
  const err = doc.validateSync();
  if (err) bad.push(`${row.ref}: ${err.message}`);
}
console.log(bad.length
  ? `\nSTILL REFUSED BY THE SCHEMA:\n  ${bad.join('\n  ')}`
  : 'All of them validate against the model.');

await movePriceLists();

await mongoose.disconnect();
process.exit(bad.length ? 1 : 0);
