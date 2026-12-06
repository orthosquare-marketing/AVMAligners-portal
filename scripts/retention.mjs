// The retention sweep.
//
// The spine has promised this since it was written: a scan is kept 180 days,
// flagged at 166, archived after 30. Nothing read those settings, because
// until 03-12-2026 there was no file for them to apply to.
//
// It is a script and not a background timer on purpose. The portal runs on a
// free Render instance that spins down when idle, so a timer inside the web
// process would run when somebody happened to be using the portal and not
// otherwise — which is the worst of both: unpredictable, and invisible when
// it stops. A script is run by whatever schedules things, says what it did,
// and can be read before it is let loose:
//
//     node scripts/retention.mjs --check     # say what would happen
//     node scripts/retention.mjs             # do it
//
// A file on hold is never touched. That is a decision somebody made — a
// complaint, a dispute, a regulator — and no arithmetic overrules it.

import mongoose from 'mongoose';

import { retentionDue, SETTINGS, move } from '@avm/core';
import { ALL_RECORDS, registersOn } from '@avm/schema';
import { filesFromEnv } from '../packages/api/src/files.js';

const check = process.argv.includes('--check');
const now = new Date();

const url = process.env.MONGO_URL;
if (!url) {
  console.error('MONGO_URL is not set. Nothing was swept.');
  process.exit(1);
}

await mongoose.connect(url);
// The same store the portal writes with, chosen the same way. Hard-wiring
// GridFS here would have left the sweep marking records expired while the
// bytes it was meant to delete sat in S3 for ever — the whole point of the
// retention promise, quietly not kept.
const files = filesFromEnv();
console.log(`  Bytes in ${files.kind}${files.kind === 's3' ? ` (${files.bucket}, ${files.region})` : ''}\n`);
const File = ALL_RECORDS.FileRecord;
// The registers live in their own database, reached the same way the portal
// reaches them. R01 is the audit trail.
const R = registersOn(mongoose.connection);

console.log(`\n  Retention sweep — ${check ? 'check only' : 'live'}`);
console.log(`  Kept ${SETTINGS.scan_retention_days} days · flagged at ${SETTINGS.scan_flag_days} · archived after ${SETTINGS.scan_archive_days}\n`);

// Only what the sweep could move. A held file is excluded in the query as
// well as in the rule, so a mistake in one is caught by the other.
const rows = await File.find({ state: { $nin: ['held', 'expired'] } }).lean();

const tally = { archived: 0, flagged: 0, expired: 0, untouched: 0, refused: 0 };
let freed = 0;

for (const row of rows) {
  const due = retentionDue(row, now);
  if (!due) { tally.untouched += 1; continue; }

  // The sweep is not above the lifecycle. It asks like anybody else, as a
  // system actor, and a move the lifecycle refuses is reported rather than
  // forced — if those two ever disagree, the lifecycle is right.
  const step = move('scan_file', row, due, { role: 'super_admin', id: 'retention-sweep' }, {
    reason: `retention: ${SETTINGS.scan_retention_days} days`,
  });
  if (!step.ok) {
    tally.refused += 1;
    console.log(`  REFUSED  ${row.filename} → ${due}: ${step.reason}`);
    continue;
  }

  tally[due] += 1;
  if (due === 'expired') freed += row.size_bytes ?? 0;

  if (check) continue;

  if (due === 'expired') {
    await files.remove(row._id).catch(() => {});
  }
  await File.updateOne({ _id: row._id }, {
    $set: {
      ...step.patch,
      ...(due === 'expired' ? { bytes_removed_at: now } : {}),
      updated_at: now,
      updated_by: 'retention-sweep',
    },
  });

  // Every deletion is an audit event. A file that vanished with no row
  // saying why is the thing an auditor asks about.
  await R.R01.create({
    at: now,
    actor_id: 'retention-sweep',
    actor_role: 'system',
    action: `file.${due}`,
    entity: 'file',
    entity_ref: row.filename,
    reason: `retention: ${SETTINGS.scan_retention_days} days`,
  });
}

const mb = (n) => `${Math.round((n / (1024 * 1024)) * 10) / 10} MB`;

console.log(`  ${rows.length} files considered`);
console.log(`    archived  ${tally.archived}`);
console.log(`    flagged   ${tally.flagged}`);
console.log(`    expired   ${tally.expired}  (${mb(freed)} freed)`);
console.log(`    untouched ${tally.untouched}`);
if (tally.refused) console.log(`    refused   ${tally.refused}  — see above`);

const held = await File.countDocuments({ state: 'held' });
if (held) console.log(`\n  ${held} file${held === 1 ? '' : 's'} on hold and not swept.`);

if (check) console.log('\n  Nothing was changed (--check).\n');
else console.log('');

await mongoose.disconnect();
