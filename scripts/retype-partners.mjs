// Moving existing accounts onto the two-type model.
//
// Written 06-12-2026, with the model change that settled there being two
// kinds of channel partner and not three. Accounts created before it carry
// `type: 'channel_partner'` — the umbrella — and a `white_label` boolean
// beside the type instead of the type saying it.
//
// Those rows still *read* fine: mongoose validates on write, not on read.
// What they cannot do is be edited, because the type they hold is no longer
// one the schema accepts, so every save fails. And they show the raw string
// `channel_partner` on screen, because the label for it is gone.
//
//     node scripts/retype-partners.mjs --check    # say what would change
//     node scripts/retype-partners.mjs            # change it
//
// What it does, and the reasoning for each:
//
// - `white_label: true` → **an OEM**, because that is what white label now
//   means. Its box level is set to `custom`, since the only white-label road
//   that existed before today was the full-artwork one — which is what any
//   such account was actually promised.
// - `white_label: false` or absent → **a distributor**, and no box level:
//   our brand goes on their box.
// - `type: 'oem'` already → left as an OEM, and given `custom` for the same
//   reason, unless it already has a level.
//
// Nothing is guessed in the direction of printing something. An account that
// ends up a distributor has its brand kit left exactly where it is rather
// than deleted — if the retype is wrong for one of them, the kit is still
// there to go back to, and a deleted kit is not.

import mongoose from 'mongoose';

import { ALL_RECORDS } from '@avm/schema';

const check = process.argv.includes('--check');

const url = process.env.MONGO_URL;
if (!url) {
  console.error('MONGO_URL is not set. Nothing was changed.');
  process.exit(1);
}

await mongoose.connect(url);

// Read through the driver rather than the model: the rows hold a `type` the
// schema no longer allows and a field it no longer declares, which is the
// whole reason this script exists. A model read would be fighting that.
const raw = mongoose.connection.collection('partners');
const rows = await raw.find({}).toArray();

const plan = [];
for (const p of rows) {
  const wasWhiteLabel = p.white_label === true || p.type === 'oem';
  const type = wasWhiteLabel ? 'oem' : 'distributor';
  const boxLevel = wasWhiteLabel ? (p.box_level ?? 'custom') : null;

  const changing = {};
  if (p.type !== type) changing.type = type;
  if ((p.box_level ?? null) !== boxLevel) changing.box_level = boxLevel;
  const dropping = 'white_label' in p;

  if (!Object.keys(changing).length && !dropping) continue;

  plan.push({
    ref: p.ref ?? String(p._id),
    name: p.name,
    was: `${p.type}${p.white_label ? ' + white_label' : ''}`,
    now: `${type}${boxLevel ? ` / ${boxLevel}` : ''}`,
    changing,
    dropping,
    _id: p._id,
  });
}

if (!plan.length) {
  console.log(`${rows.length} accounts, all already on the two-type model. Nothing to do.`);
  await mongoose.disconnect();
  process.exit(0);
}

console.log(`${rows.length} accounts, ${plan.length} to move:\n`);
for (const row of plan) {
  console.log(`  ${String(row.ref).padEnd(10)} ${String(row.name).padEnd(26)} ${row.was}  →  ${row.now}`);
}

if (check) {
  console.log('\n--check: nothing was changed.');
  await mongoose.disconnect();
  process.exit(0);
}

let moved = 0;
for (const row of plan) {
  const update = {};
  if (Object.keys(row.changing).length) update.$set = row.changing;
  // The field is gone from the schema, so it has to go from the rows too —
  // a strict model refuses to save a document carrying a field it does not
  // declare, which would leave these accounts just as uneditable as before.
  if (row.dropping) update.$unset = { white_label: '' };

  await raw.updateOne({ _id: row._id }, update);
  moved += 1;
}

console.log(`\n${moved} accounts moved. Every one of them can be edited again.`);

// And prove it: read them back through the model, which is what the portal
// does. A row this script leaves in a state the schema refuses is a row
// somebody discovers the next time they press save.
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

await mongoose.disconnect();
process.exit(bad.length ? 1 : 0);
