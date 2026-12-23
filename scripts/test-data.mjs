// Tidying the test data on the hosted portal, a step at a time.
//
//   node scripts/test-data.mjs --list      what is in here; changes nothing
//   node scripts/test-data.mjs --label     put "Test" on the test records kept, then list
//   node scripts/test-data.mjs --preview   what TEST_DELETE would take out
//   node scripts/test-data.mjs --delete    take it out
//
//   TEST_LABEL    references to label besides the stamped sample rows
//   TEST_DELETE   references to delete, separated by commas
//
// Asked for by Gaurav on 23-12-2026: delete the unwanted test data, and put
// Test on what stays. `demo-data.mjs --remove` cannot do that. It takes out
// every sample row at once, the price lists included, and it cannot see a
// record somebody typed in by hand while trying the portal.
//
// Nothing is deleted by guesswork: only what TEST_DELETE names, plus the rows
// that hang off it, and nothing at all if a record that stays points at one
// that goes. Register rows stay, as they always do.
//
// The host's log is read by whoever can open the host. A stamped sample row
// is invented, so its name is printed; anybody else's is cut to initials.

import mongoose from 'mongoose';

import { ALL_RECORDS, registersOn } from '@avm/schema';
import { filesFromEnv } from '../packages/api/src/files.js';
import {
  MARK, NAMEABLE, NAME_FIELDS, handleOf, planDeletes, planLabels,
} from './test-data-plan.mjs';

const mode = ['--list', '--label', '--preview', '--delete'].find((m) => process.argv.includes(m));
if (!mode) {
  console.error('Say which: --list, --label, --preview or --delete.');
  process.exit(1);
}
if (!process.env.MONGO_URL) {
  console.error('MONGO_URL is not set. Nothing was read.');
  process.exit(1);
}
const named = (key) => (process.env[key] ?? '').split(',').map((s) => s.trim()).filter(Boolean);

await mongoose.connect(process.env.MONGO_URL, { serverSelectionTimeoutMS: 15000 });

const modelFor = Object.fromEntries(Object.values(ALL_RECORDS).map((M) => [M.collection.name, M]));
const rows = {};
const read = async () => {
  for (const [name, M] of Object.entries(modelFor)) {
    if (['refresh_tokens', 'sequences', 'outbox'].includes(name)) continue;
    // The raw driver, so a row the model no longer describes is still seen.
    rows[name] = await M.collection.find({}, { projection: { password_hash: 0 } }).toArray();
  }
};
await read();

const day = (d) => (d ? new Date(d).toISOString().slice(0, 10).split('-').reverse().join('-') : '?');
const initials = (s) => String(s).split(/\s+/).filter(Boolean).map((w) => `${w[0]}.`).join(' ');
const nameOf = (c, row) => {
  const name = row[NAME_FIELDS[c]?.[0]];
  if (!name) return '';
  return row.created_by === MARK ? name : initials(name);
};
const roleOf = new Map((rows.users ?? []).map((u) => [String(u._id), u.role]));
const line = (c, row) => [
  `    ${handleOf(c, row)}`.padEnd(28), nameOf(c, row).padEnd(34), String(row.state ?? '').padEnd(18),
  day(row.created_at), row.created_by === MARK ? 'sample' : `by ${roleOf.get(row.created_by) ?? 'unknown'}`,
].join('  ');

const audit = async (action, c, row, reason) => {
  await registersOn(mongoose.connection).R01.create({
    action, entity: c, entity_id: String(row._id), entity_ref: row.ref ?? undefined, reason,
    actor_id: 'test-data', actor_role: 'super_admin', actor_name: 'Test data clean-up',
    created_by: 'test-data', release: process.env.RELEASE ?? 'unknown',
  });
};

let failed = false;

if (mode === '--label') {
  const { changes, unknown } = planLabels(rows, named('TEST_LABEL'));
  if (unknown.length) {
    console.error(`  Not found, so nothing was labelled: ${unknown.join(', ')}`);
    failed = true;
  } else {
    for (const { collection, row, change } of changes) {
      await modelFor[collection].updateOne(
        { _id: row._id },
        { $set: { ...change, updated_at: new Date(), updated_by: 'test-data' } },
      );
      await audit('update', collection, row, 'Labelled as test data');
    }
    console.log(`  ${changes.length} record(s) now say Test.`);
  }
}

// After a label as well: one deploy then does the labelling and gives the
// list that the deletions are chosen from.
if (mode === '--list' || mode === '--label') {
  await read();
  console.log(`\n  TEST DATA LIST — ${mongoose.connection.name}\n`);
  for (const [c, list] of Object.entries(rows)) {
    if (!list.length) continue;
    const sample = list.filter((r) => r.created_by === MARK).length;
    console.log(`  ${c}: ${list.length} (${sample} sample, ${list.length - sample} not)`);
    if (NAMEABLE.includes(c) || c === 'users') for (const row of list) console.log(line(c, row));
  }
  console.log('\n  END OF TEST DATA LIST\n');
}

if (mode === '--preview' || mode === '--delete') {
  const { going, blocked, unknown } = planDeletes(rows, named('TEST_DELETE'));
  if (unknown.length) console.log(`  Not found: ${unknown.join(', ')}`);
  for (const g of going) console.log(`${line(g.collection, g.row)}  ${g.why}`);
  for (const b of blocked) console.log(`  BLOCKED: ${b}`);

  if (mode === '--preview') {
    console.log(`\n  ${going.length} would go${blocked.length ? ', but it is blocked' : ''}. Nothing is changed.\n`);
  } else if (blocked.length) {
    console.error('  Nothing was deleted. Name the blocking records too, or leave these.');
    failed = true;
  } else {
    const files = filesFromEnv();
    // Children first, so a run that stops partway leaves a parent to name again.
    for (const { collection, row } of [...going].reverse()) {
      await audit('delete', collection, row, 'Unwanted test data');
      if (collection === 'files') await files.remove(row._id);
      if (row.face_file_id) {
        await files.remove(row.face_file_id);
        await modelFor.files.deleteOne({ _id: row.face_file_id });
      }
      await modelFor[collection].deleteOne({ _id: row._id });
    }
    console.log(`  ${going.length} record(s) deleted. Register rows stay.`);
  }
}

await mongoose.disconnect();
process.exit(failed ? 1 : 0);
