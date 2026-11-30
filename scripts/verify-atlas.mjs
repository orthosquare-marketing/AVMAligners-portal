// Prove the cluster is set up correctly, against the real thing.
//
//   node scripts/verify-atlas.mjs
//
// Needs MONGO_URL in .env. It writes a handful of rows into the real
// databases, checks what it can and cannot do, and tells you plainly what is
// right and what is not. Nothing it writes is left behind except the register
// rows, which by design cannot be removed — they carry 'verification' in
// their action so they are obvious in the audit trail.
//
// The important check is the last one. Every unit test in this repository
// proves the application refuses to alter a register. Only this script can
// prove the database refuses it too, which is the difference between one lock
// and two.

import 'dotenv/config';
import mongoose from 'mongoose';

import { ALL_RECORDS, registersOn, REGISTER_DB } from '@avm/schema';
import { SETTINGS, UNDECIDED } from '@avm/core';

const ok = (s) => console.log(`  ok    ${s}`);
const bad = (s) => { console.log(`  FAIL  ${s}`); failures += 1; };
let failures = 0;

const uri = process.env.MONGO_URL;
if (!uri) {
  console.error('MONGO_URL is not set. Copy .env.example to .env and fill it in.');
  process.exit(1);
}
if (uri.includes('<db_password>')) {
  console.error('MONGO_URL still has <db_password> in it. Put the real password there.');
  process.exit(1);
}

console.log('\nAVMAligners — checking the Atlas set-up\n');

mongoose.set('strictQuery', true);
await mongoose.connect(uri, { serverSelectionTimeoutMS: 15000 });

const admin = mongoose.connection.db.admin();
const REGISTERS = registersOn(mongoose.connection);

// --- 1. where it is -------------------------------------------------------

console.log('The cluster');
try {
  const info = await admin.command({ buildInfo: 1 });
  ok(`MongoDB ${info.version}`);
} catch { bad('could not read the server version'); }

const dbName = mongoose.connection.name;
dbName === 'avmaligners'
  ? ok(`operational database is ${dbName}`)
  : bad(`operational database is ${dbName}, expected avmaligners`);

ok(`registers go to ${REGISTER_DB}`);

// The region is a DPDP matter, not a performance one. It cannot be read from
// a connection, so this reports the host for somebody to check by eye.
const host = uri.split('@')[1]?.split('/')[0] ?? 'unknown';
console.log(`  note  host is ${host} — confirm in Atlas that it is ap-south-1 (Mumbai)`);

// --- 2. the application can do its work -----------------------------------

console.log('\nThe application user');
const probeRef = `VERIFY-${Date.now()}`;

try {
  await ALL_RECORDS.Sequence.findOneAndUpdate(
    { key: probeRef }, { $inc: { next: 1 } }, { upsert: true, new: true },
  );
  ok('can allocate a reference');
  await ALL_RECORDS.Sequence.deleteOne({ key: probeRef });
  ok('can clean up after itself in the operational database');
} catch (e) {
  bad(`cannot write to the operational database: ${e.message}`);
}

// --- 3. the registers accept evidence -------------------------------------

console.log('\nThe registers');
let written = null;
try {
  written = await REGISTERS.R01.create({
    at: new Date(),
    action: 'verification',
    entity: 'setup',
    entity_ref: probeRef,
    actor_id: 'verify-script',
    actor_role: 'super_admin',
    created_by: 'verify-script',
    release: process.env.RELEASE ?? 'verify',
  });
  ok('can write an audit event');
} catch (e) {
  bad(`cannot write an audit event: ${e.message}`);
}

// --- 4. the two locks -----------------------------------------------------
//
// First the application's. Then the database's. They are different things and
// a setup that passes one and fails the other is worth knowing about.

console.log('\nThe first lock: the application refuses');
try {
  await REGISTERS.R01.updateOne({ _id: written?._id }, { $set: { action: 'tampered' } });
  bad('the model allowed an update to a register');
} catch (e) {
  e.code === 'APPEND_ONLY'
    ? ok('the model refuses to update a register')
    : bad(`refused, but not for the right reason: ${e.message}`);
}

console.log('\nThe second lock: the database refuses');
if (!written) {
  bad('skipped — nothing was written to test against');
} else {
  // Straight to the driver, going round the model entirely. This is what
  // somebody with the connection string and a mongo shell would do.
  const raw = mongoose.connection.useDb(REGISTER_DB).collection('r01_audit_events');

  try {
    await raw.updateOne({ _id: written._id }, { $set: { action: 'tampered' } });
    bad('THE DATABASE ALLOWED AN UPDATE TO A REGISTER');
    console.log('        The avmaligners_app user has more rights than it should.');
    console.log('        Check it holds registerAppendOnly on avmaligners_registers,');
    console.log('        and does NOT hold readWrite or readWriteAnyDatabase there.');
  } catch (e) {
    /not authorized|Unauthorized/i.test(e.message)
      ? ok('the database refuses to update a register')
      : bad(`refused, but not for the right reason: ${e.message}`);
  }

  try {
    await raw.deleteOne({ _id: written._id });
    bad('THE DATABASE ALLOWED A REGISTER ROW TO BE DELETED');
  } catch (e) {
    /not authorized|Unauthorized/i.test(e.message)
      ? ok('the database refuses to delete a register row')
      : bad(`refused, but not for the right reason: ${e.message}`);
  }
}

// --- 5. money -------------------------------------------------------------

console.log('\nConventions');
SETTINGS.money_unit === 'paise' ? ok('money is held in paise') : bad('money unit is wrong');
SETTINGS.region === 'india' ? ok('region is set to india') : bad('region is wrong');
SETTINGS.date_format === 'DD-MM-YYYY' ? ok('dates are DD-MM-YYYY') : bad('date format is wrong');

console.log(`\n  ${UNDECIDED.length} settings still undecided: ${UNDECIDED.join(', ')}`);

// --- done -----------------------------------------------------------------

await mongoose.disconnect();

if (failures === 0) {
  console.log('\nEverything checks out. The portal can be pointed at this cluster.\n');
  process.exit(0);
}
console.log(`\n${failures} thing${failures === 1 ? '' : 's'} to fix before this is used for real.\n`);
process.exit(1);
