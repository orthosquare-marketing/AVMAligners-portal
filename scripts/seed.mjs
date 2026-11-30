// The first sign-in.
//
//   node scripts/seed.mjs you@avmsmiles.com "Your Name"
//
// Creates one Super Admin and prints a temporary password once. That password
// is not stored anywhere and cannot be looked up: if it is lost, run this
// again with the same address and it makes a new one.
//
// Nothing else is seeded. A live portal starts empty on purpose — the first
// real partner, the first real case and the first real price list are entered
// by the people who will have to live with them, and sample data in a
// production database is how a sample patient ends up on an invoice.

import 'dotenv/config';
import mongoose from 'mongoose';

import { ALL_RECORDS, registersOn } from '@avm/schema';
import { byKey } from '@avm/core';
import { hashPassword, temporaryPassword } from '../packages/api/src/auth.js';

const [email, ...nameParts] = process.argv.slice(2);
const name = nameParts.join(' ');

if (!email || !name) {
  console.error('Usage: node scripts/seed.mjs you@avmsmiles.com "Your Name"');
  process.exit(1);
}

const uri = process.env.MONGO_URL;
if (!uri || uri.includes('<db_password>')) {
  console.error('MONGO_URL is not set, or still has <db_password> in it.');
  process.exit(1);
}

mongoose.set('strictQuery', true);
await mongoose.connect(uri, { serverSelectionTimeoutMS: 15000 });

const lower = email.toLowerCase().trim();
const role = byKey.super_admin;
const temp = temporaryPassword();
const now = new Date();

const existing = await ALL_RECORDS.User.findOne({ email: lower });

if (existing) {
  // Same address again means the password was lost. A new one, and every
  // open session ended, because a password reset that leaves old sessions
  // alive is not a reset.
  await ALL_RECORDS.User.updateOne({ _id: existing._id }, {
    $set: {
      password_hash: await hashPassword(temp),
      must_change_password: true,
      failed_sign_ins: 0,
      locked_until: null,
      state: 'active',
      updated_at: now,
      updated_by: 'seed',
    },
  });
  await ALL_RECORDS.RefreshToken.updateMany(
    { user_id: String(existing._id), revoked_at: null },
    { $set: { revoked_at: now } },
  );
  console.log(`\n  ${lower} already existed. New temporary password, all sessions ended.`);
} else {
  await ALL_RECORDS.User.create({
    name,
    email: lower,
    role: 'super_admin',
    level: role.level,
    password_hash: await hashPassword(temp),
    must_change_password: true,
    failed_sign_ins: 0,
    locked_until: null,
    partner_id: null,
    territories: [],
    stations: [],
    state: 'active',
    state_changed_at: now,
    state_changed_by: 'seed',
    created_at: now,
    created_by: 'seed',
    updated_at: now,
    updated_by: 'seed',
  });
  console.log(`\n  Super Admin created: ${lower}`);
}

// The seed is an action on the system and goes in the trail like any other.
const REGISTERS = registersOn(mongoose.connection);
await REGISTERS.R01.create({
  at: now,
  action: existing ? 'user.password_reset' : 'user.create',
  entity: 'user',
  entity_ref: lower,
  actor_id: 'seed',
  actor_role: 'super_admin',
  actor_name: 'seed script',
  created_by: 'seed',
  release: process.env.RELEASE ?? 'seed',
});

console.log(`  Temporary password: ${temp}`);
console.log('\n  Sign in, change it immediately, then create the real users from inside.');
console.log('  This password is not stored anywhere and cannot be looked up again.\n');

await mongoose.disconnect();
