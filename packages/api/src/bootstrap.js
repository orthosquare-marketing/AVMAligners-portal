// The first account, on a host with no shell.
//
// scripts/seed.mjs is the ordinary way to make the first Super Admin, and it
// is the better way: it invents a temporary password, prints it once and
// stores it nowhere. But it has to be run somewhere, and a free Render
// instance has no shell to run it in.
//
// So: if the portal starts and there is not one single user, and the host has
// been given SEED_EMAIL and SEED_PASSWORD, it makes that one account and
// nothing else. The password is chosen by the person deploying and lives in
// the host's secret store, which is where a secret belongs. It is never
// printed, never written to a log, and never returned by any route — the same
// rule as everywhere else in this portal.
//
// This runs once. The moment a user exists the whole thing is skipped, so
// leaving the variables set does not reset anybody's password, and deleting
// them after the first sign-in costs nothing.

import { byKey } from '@avm/core';
import { hashPassword } from './auth.js';

/** The shortest password this will accept. A first account that can reach
 *  every record in the portal is not protected by eight characters. */
const MINIMUM = 12;

export async function bootstrapFirstUser({ User, audit, release }) {
  const anybody = await User.countDocuments({});
  if (anybody > 0) return { done: false, why: 'users already exist' };

  const email = process.env.SEED_EMAIL?.toLowerCase().trim();
  const password = process.env.SEED_PASSWORD;
  const name = process.env.SEED_NAME?.trim();

  if (!email || !password) {
    console.log(
      'No users yet. Set SEED_EMAIL, SEED_PASSWORD and SEED_NAME on the host '
      + 'to create the first Super Admin, or run scripts/seed.mjs.',
    );
    return { done: false, why: 'nothing to go on' };
  }

  if (password.length < MINIMUM) {
    // Refused out loud, because a silently skipped bootstrap looks exactly
    // like a portal nobody can sign in to.
    console.error(`SEED_PASSWORD is shorter than ${MINIMUM} characters. No account made.`);
    return { done: false, why: 'password too short' };
  }

  const now = new Date();
  await User.create({
    name: name || 'Super Admin',
    email,
    role: 'super_admin',
    level: byKey.super_admin.level,
    password_hash: await hashPassword(password),
    // The person deploying chose this password themselves, so there is no
    // temporary one to force a change of. They can change it from inside.
    must_change_password: false,
    failed_sign_ins: 0,
    locked_until: null,
    partner_id: null,
    territories: [],
    stations: [],
    state: 'active',
    state_changed_at: now,
    state_changed_by: 'bootstrap',
    created_at: now,
    created_by: 'bootstrap',
    updated_at: now,
    updated_by: 'bootstrap',
  });

  // Making the first account is an act on the system, and it goes in the
  // trail like every other one.
  await audit({
    at: now,
    action: 'user.create',
    entity: 'user',
    entity_ref: email,
    after: 'super_admin',
    actor_id: 'bootstrap',
    actor_role: 'super_admin',
    actor_name: 'first start',
    created_by: 'bootstrap',
    release,
  });

  console.log(`First Super Admin created: ${email}. Remove SEED_PASSWORD from the host now.`);
  return { done: true };
}
