// Sign-in, sessions and passwords.
//
// What is kept from the first version: the rate limit, the lockout after five
// failures, refresh-token rotation so a stolen token works once, and the
// same sentence for a wrong email as for a wrong password. That was all
// right, and rewriting working security to match a new file layout is how
// holes get introduced.
//
// What changed is the claims. The old token carried a list of permissions.
// That is a copy of the rules travelling around inside a token: it goes stale
// the moment a role is edited, and it cannot be withdrawn until the token
// expires. The token now carries who the user is — role, level, partner,
// territories, stations — and the rules are read from the spine on every
// request. Changing a role takes effect on the next request rather than in
// fifteen minutes.

import jwt from 'jsonwebtoken';
import bcrypt from 'bcryptjs';
import { randomBytes, createHash, timingSafeEqual } from 'node:crypto';
import { byKey } from '@avm/core';

const ISSUER = 'avmaligners';
const MAX_FAILS = 5;
const LOCK_MINUTES = 15;

// Cost 12 in use, lower in tests: a test suite that takes four minutes
// because of bcrypt is a test suite people stop running.
const COST = () => parseInt(process.env.BCRYPT_COST ?? '12', 10);

function secret() {
  const s = process.env.JWT_SECRET;
  if (!s || s.length < 32) throw new Error('JWT_SECRET must be set and at least 32 characters.');
  return s;
}

export const hashPassword = (plain) => bcrypt.hash(plain, COST());
export const checkPassword = (plain, hash) => bcrypt.compare(plain, hash ?? '');
export const sha256 = (s) => createHash('sha256').update(String(s)).digest('hex');

/**
 * A temporary password for a new user. Returned once, in the response that
 * creates them, and never stored, logged or emailed from here. The `pwd`
 * claim means the session can do exactly one thing: set a real password.
 */
export function temporaryPassword() {
  // No l, I, 1, O or 0: this gets read down a telephone line.
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
  const bytes = randomBytes(16);
  return Array.from(bytes, (b) => alphabet[b % alphabet.length]).join('');
}

export function assertStrongPassword(plain) {
  const p = String(plain ?? '');
  if (p.length < 12) return 'A password needs at least twelve characters.';
  if (!/[a-z]/.test(p) || !/[A-Z]/.test(p)) return 'A password needs both small and capital letters.';
  if (!/[0-9]/.test(p)) return 'A password needs at least one number.';
  return null;
}

/**
 * The claims. Who they are, not what they may do.
 */
export function claimsFor(user) {
  const role = byKey[user.role];
  if (!role) throw new Error(`Unknown role ${user.role}`);
  return {
    sub: String(user._id),
    name: user.name,
    email: user.email,
    role: user.role,
    level: role.level,                 // from the spine, not from the record
    partner_id: user.partner_id ?? null,
    dentist_id: user.dentist_id ?? null,
    territories: user.territories ?? [],
    stations: user.stations ?? [],
    ...(user.must_change_password ? { pwd: true } : {}),
  };
}

export function signAccess(user, ttl = process.env.ACCESS_TOKEN_TTL ?? '15m') {
  return jwt.sign(claimsFor(user), secret(), { expiresIn: ttl, issuer: ISSUER });
}

export function verifyAccess(token) {
  return jwt.verify(token, secret(), { issuer: ISSUER });
}

/**
 * A user on a temporary password can reach nothing but the password change.
 * Checked here rather than per route, because a route added next year will
 * not remember to check it.
 */
export function blockUntilPasswordChanged(req, res, next) {
  if (req.claims?.pwd && !req.allowPasswordChange) {
    return res.status(403).json({
      error: 'Set your own password before doing anything else.',
      code: 'MUST_CHANGE_PASSWORD',
    });
  }
  next();
}

export async function issueTokens(store, user) {
  const refresh = randomBytes(32).toString('hex');
  const days = parseInt(process.env.REFRESH_TOKEN_DAYS ?? '30', 10);
  await store.insert('refresh_tokens', {
    user_id: String(user._id),
    token_hash: sha256(refresh),
    expires_at: new Date(Date.now() + days * 86400000),
    revoked_at: null,
    created_at: new Date(),
    created_by: String(user._id),
  });
  return { access_token: signAccess(user), refresh_token: refresh };
}

// ---------------------------------------------------------------------------
// Sign-in
// ---------------------------------------------------------------------------

/**
 * One sentence for every kind of failure. "No such email" tells somebody
 * trying addresses which ones are real, which is a list of our staff and our
 * partners given away one guess at a time.
 */
const WRONG = 'Email or password is incorrect.';

export async function signIn(store, { email, password }, { now = new Date() } = {}) {
  const lower = String(email ?? '').toLowerCase().trim();
  // The hash is withheld unless it is asked for by name. This is one of the
  // two places that asks.
  const user = await store.findOne('users', { email: lower }, { secret: true });

  // The work is done even when there is no such user, so that a missing
  // account does not answer measurably faster than a wrong password.
  const hash = user?.password_hash ?? '$2a$10$0000000000000000000000000000000000000000000000000000';
  const ok = await checkPassword(password, hash);

  // An invitation is accepted by using it. A new login is created `invited`
  // and had no way out of that state: sign-in asked for `active` and nothing
  // made anybody active, so every account made through the portal was handed
  // a temporary password it could never use. Signing in for the first time is
  // what acceptance means, so `invited` is let through here and turned into
  // `active` below, once the password has actually checked out.
  //
  // `disabled` stays refused, and is the only state that keeps somebody out.
  const SIGNS_IN = ['active', 'invited'];
  if (!user || !SIGNS_IN.includes(user.state)) return { ok: false, reason: WRONG };

  if (user.locked_until && new Date(user.locked_until) > now) {
    return { ok: false, reason: `This account is locked after too many attempts. Try again in ${LOCK_MINUTES} minutes.`, locked: true };
  }

  if (!ok) {
    const fails = (user.failed_sign_ins ?? 0) + 1;
    const patch = fails >= MAX_FAILS
      ? { failed_sign_ins: 0, locked_until: new Date(now.getTime() + LOCK_MINUTES * 60000) }
      : { failed_sign_ins: fails };
    await store.update('users', { _id: user._id }, patch);
    return { ok: false, reason: WRONG, failed: true, user };
  }

  const accepted = user.state === 'invited';
  await store.update('users', { _id: user._id }, {
    failed_sign_ins: 0,
    locked_until: null,
    last_signed_in_at: now,
    // The invitation has been used. A wrong password does not do this, so an
    // invitation somebody else is guessing at stays an invitation.
    ...(accepted ? { state: 'active', state_changed_at: now } : {}),
  });

  return {
    ok: true,
    user: accepted ? { ...user, state: 'active' } : user,
    accepted,
    tokens: await issueTokens(store, user),
  };
}

/** Each refresh token works once. A stolen one is spent by whoever uses it
 *  first, and the theft shows up as the real user being signed out. */
export async function refreshSession(store, refreshToken) {
  const row = await store.findOne('refresh_tokens', { token_hash: sha256(refreshToken) });
  const expired = !row || row.revoked_at || new Date(row.expires_at) < new Date();
  if (expired) return { ok: false, reason: 'Session expired. Please sign in again.' };

  const user = await store.findOne('users', { _id: row.user_id });
  if (!user || user.state !== 'active') {
    return { ok: false, reason: 'Session expired. Please sign in again.' };
  }

  await store.update('refresh_tokens', { token_hash: row.token_hash }, { revoked_at: new Date() });
  return { ok: true, user, tokens: await issueTokens(store, user) };
}

export async function signOut(store, refreshToken) {
  await store.update('refresh_tokens', { token_hash: sha256(refreshToken) }, { revoked_at: new Date() });
  return { ok: true };
}

/** Constant-time compare for the service-to-service key. */
export function sameKey(given, expected) {
  const a = Buffer.from(String(given ?? ''));
  const b = Buffer.from(String(expected ?? ''));
  return b.length >= 16 && a.length === b.length && timingSafeEqual(a, b);
}
