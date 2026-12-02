import { test } from 'node:test';
import assert from 'node:assert/strict';

import { portal, call, SEED } from './harness.js';
import { hashPassword, temporaryPassword, assertStrongPassword, claimsFor } from '../src/auth.js';

// A portal with real users in it, signed in over the wire with real tokens.

async function withUsers() {
  const hash = await hashPassword('CorrectHorse99');
  const seed = {
    ...SEED,
    users: [
      {
        _id: 'u-02', name: 'Admin', email: 'admin@avmsmiles.com', role: 'admin', level: 90,
        password_hash: hash, state: 'active', failed_sign_ins: 0, locked_until: null,
        must_change_password: false, created_at: new Date(), created_by: 'u-01',
      },
      {
        _id: 'u-07', name: 'Coastal Dental Supplies', email: 'coastal@example.com',
        role: 'partner', level: 20, partner_id: 'p-coastal',
        password_hash: hash, state: 'active', failed_sign_ins: 0, locked_until: null,
        must_change_password: false, created_at: new Date(), created_by: 'u-02',
      },
      {
        _id: 'u-99', name: 'Left Last Month', email: 'gone@avmsmiles.com', role: 'accounts',
        level: 55, password_hash: hash, state: 'disabled', failed_sign_ins: 0,
        locked_until: null, must_change_password: false, created_at: new Date(), created_by: 'u-02',
      },
      {
        _id: 'u-01', name: 'Super Admin', email: 'super@avmsmiles.com', role: 'super_admin',
        level: 100, password_hash: hash, state: 'active', failed_sign_ins: 0,
        locked_until: null, must_change_password: false, created_at: new Date(), created_by: 'u-01',
      },
    ],
    refresh_tokens: [],
  };
  return portal({ seed });
}

const signIn = (app, email, password) =>
  call(app, 'POST', '/api/session/sign-in', { body: { email, password } });

// --- signing in -----------------------------------------------------------

test('the right password signs you in and the token works', async () => {
  const { app } = await withUsers();
  const { status, body } = await signIn(app, 'admin@avmsmiles.com', 'CorrectHorse99');
  assert.equal(status, 200);
  assert.ok(body.access_token);
  assert.ok(body.refresh_token);

  const me = await call(app, 'GET', '/api/me', { as: body.access_token });
  assert.equal(me.status, 200);
  assert.equal(me.body.me.role, 'admin');
  assert.equal(me.body.me.role_name, 'Admin');
});

test('a wrong password and an email nobody has give the same answer', async () => {
  const { app } = await withUsers();
  const wrong = await signIn(app, 'admin@avmsmiles.com', 'nope');
  const missing = await signIn(app, 'nobody@avmsmiles.com', 'nope');
  assert.equal(wrong.status, 401);
  assert.equal(missing.status, 401);
  assert.equal(wrong.body.error, missing.body.error);
  // Otherwise somebody guessing addresses learns our staff list one try at a
  // time, which is a list worth having if you want to send a convincing mail.
  assert.equal(wrong.body.error, 'Email or password is incorrect.');
});

test('a disabled user cannot sign in, and is not told that is why', async () => {
  const { app } = await withUsers();
  const { status, body } = await signIn(app, 'gone@avmsmiles.com', 'CorrectHorse99');
  assert.equal(status, 401);
  assert.equal(body.error, 'Email or password is incorrect.');
});

test('five wrong attempts lock the account for fifteen minutes', async () => {
  const { app } = await withUsers();
  for (let i = 0; i < 5; i += 1) await signIn(app, 'admin@avmsmiles.com', 'nope');

  // Even the right password, now.
  const { status, body } = await signIn(app, 'admin@avmsmiles.com', 'CorrectHorse99');
  assert.equal(status, 401);
  assert.match(body.error, /locked after too many attempts/);
  assert.match(body.error, /15 minutes/);
});

test('a successful sign-in clears the failures', async () => {
  const { app, store } = await withUsers();
  await signIn(app, 'admin@avmsmiles.com', 'nope');
  await signIn(app, 'admin@avmsmiles.com', 'nope');
  await signIn(app, 'admin@avmsmiles.com', 'CorrectHorse99');
  assert.equal(store._data.users.find((u) => u._id === 'u-02').failed_sign_ins, 0);
});

test('every attempt is in the audit trail, good and bad', async () => {
  const { app, store } = await withUsers();
  await signIn(app, 'admin@avmsmiles.com', 'nope');
  await signIn(app, 'admin@avmsmiles.com', 'CorrectHorse99');
  const actions = store.events.map((e) => e.action);
  assert.ok(actions.includes('sign_in.failed'));
  assert.ok(actions.includes('sign_in'));
});

test('no audit event anywhere carries a password', async () => {
  const { app, store } = await withUsers();
  await signIn(app, 'admin@avmsmiles.com', 'CorrectHorse99');
  await signIn(app, 'admin@avmsmiles.com', 'nope');
  const text = JSON.stringify(store.events);
  assert.ok(!text.includes('CorrectHorse99'));
  assert.ok(!text.includes('nope'));
  assert.ok(!/password_hash|\$2a\$/.test(text));
});

// --- the token carries who you are, not what you may do -------------------

test('the token carries role, level and scope — never a permission list', () => {
  const claims = claimsFor({
    _id: 'u-07', name: 'Coastal', email: 'c@example.com', role: 'partner',
    partner_id: 'p-coastal',
  });
  assert.equal(claims.role, 'partner');
  assert.equal(claims.partner_id, 'p-coastal');
  assert.equal(claims.level, 20);            // from the spine, not the record
  assert.ok(!('permissions' in claims), 'the rules must not travel in the token');
  assert.ok(!('password_hash' in claims));
});

test('the level in the token comes from the spine, not from the record', () => {
  // Somebody editing a user row to level 100 does not become Super Admin.
  const claims = claimsFor({ _id: 'x', name: 'n', email: 'e@x.com', role: 'partner', level: 100 });
  assert.equal(claims.level, 20);
});

// --- sessions -------------------------------------------------------------

test('a refresh token works once', async () => {
  const { app } = await withUsers();
  const { body } = await signIn(app, 'admin@avmsmiles.com', 'CorrectHorse99');

  const first = await call(app, 'POST', '/api/session/refresh', {
    body: { refresh_token: body.refresh_token },
  });
  assert.equal(first.status, 200);
  assert.ok(first.body.access_token);

  // The same one again. A stolen token is spent by whoever uses it first,
  // and the theft shows up as the real user being signed out.
  const again = await call(app, 'POST', '/api/session/refresh', {
    body: { refresh_token: body.refresh_token },
  });
  assert.equal(again.status, 401);
});

test('signing out ends that session', async () => {
  const { app } = await withUsers();
  const { body } = await signIn(app, 'admin@avmsmiles.com', 'CorrectHorse99');
  await call(app, 'POST', '/api/session/sign-out', { body: { refresh_token: body.refresh_token } });
  const after = await call(app, 'POST', '/api/session/refresh', {
    body: { refresh_token: body.refresh_token },
  });
  assert.equal(after.status, 401);
});

// --- passwords ------------------------------------------------------------

test('a weak password is refused and told what is missing', () => {
  assert.match(assertStrongPassword('short'), /twelve characters/);
  assert.match(assertStrongPassword('alllowercase1234'), /small and capital/);
  assert.match(assertStrongPassword('NoNumbersInHere'), /one number/);
  assert.equal(assertStrongPassword('CorrectHorse99'), null);
});

test('changing a password ends every other session', async () => {
  const { app } = await withUsers();
  const a = (await signIn(app, 'admin@avmsmiles.com', 'CorrectHorse99')).body;
  const b = (await signIn(app, 'admin@avmsmiles.com', 'CorrectHorse99')).body;

  const changed = await call(app, 'POST', '/api/session/password', {
    as: a.access_token,
    body: { current: 'CorrectHorse99', next: 'AnotherGood77' },
  });
  assert.equal(changed.status, 200);

  // The other session's refresh token is dead. If the password was changed
  // because somebody had seen it, leaving their session alive defeats the
  // point of changing it.
  const other = await call(app, 'POST', '/api/session/refresh', {
    body: { refresh_token: b.refresh_token },
  });
  assert.equal(other.status, 401);

  // And the new password is the one that works.
  assert.equal((await signIn(app, 'admin@avmsmiles.com', 'AnotherGood77')).status, 200);
  assert.equal((await signIn(app, 'admin@avmsmiles.com', 'CorrectHorse99')).status, 401);
});

test('the same password again is refused', async () => {
  const { app } = await withUsers();
  const { body } = await signIn(app, 'admin@avmsmiles.com', 'CorrectHorse99');
  const r = await call(app, 'POST', '/api/session/password', {
    as: body.access_token,
    body: { current: 'CorrectHorse99', next: 'CorrectHorse99' },
  });
  assert.equal(r.status, 400);
  assert.match(r.body.error, /must be different/);
});

test('a temporary password is readable down a telephone line', () => {
  for (let i = 0; i < 50; i += 1) {
    const p = temporaryPassword();
    assert.equal(p.length, 16);
    assert.ok(!/[lI1O0]/.test(p), `${p} has a character that gets misheard`);
  }
  assert.notEqual(temporaryPassword(), temporaryPassword());
});

// --- creating users -------------------------------------------------------

test('the level rule: an Admin cannot create another Admin', async () => {
  const { app } = await withUsers();
  const { body } = await signIn(app, 'admin@avmsmiles.com', 'CorrectHorse99');

  const r = await call(app, 'POST', '/api/users', {
    as: body.access_token,
    body: { name: 'Second Admin', email: 'admin2@avmsmiles.com', role: 'admin' },
  });
  assert.equal(r.status, 403);
  assert.match(r.body.error, /at or above their own level/);
});

test('Super Admin can create an Admin', async () => {
  const { app } = await withUsers();
  const { body } = await signIn(app, 'super@avmsmiles.com', 'CorrectHorse99');
  const r = await call(app, 'POST', '/api/users', {
    as: body.access_token,
    body: { name: 'New Admin', email: 'admin2@avmsmiles.com', role: 'admin' },
  });
  assert.equal(r.status, 201);
});

test('the temporary password is said once and stored nowhere', async () => {
  const { app, store } = await withUsers();
  const { body } = await signIn(app, 'admin@avmsmiles.com', 'CorrectHorse99');

  const r = await call(app, 'POST', '/api/users', {
    as: body.access_token,
    body: { name: 'New Planner', email: 'planner@avmsmiles.com', role: 'planner' },
  });
  assert.equal(r.status, 201);
  const temp = r.body.temporary_password;
  assert.ok(temp && temp.length === 16);
  assert.match(r.body.note, /not stored anywhere/);

  // Not in the record, not in the audit trail, nowhere.
  const written = store._data.users.find((u) => u.email === 'planner@avmsmiles.com');
  assert.ok(!JSON.stringify(written).includes(temp));
  assert.ok(!JSON.stringify(store.events).includes(temp));
  assert.ok(written.must_change_password);
  assert.equal(written.state, 'invited');

  // The response does not carry the hash either.
  assert.ok(!('password_hash' in r.body.user));
});

test('the store withholds the password hash unless it is asked for by name', async () => {
  // The schema marks the hash `select: false`, so the database leaves it out
  // of an ordinary read. The stand-in has to do the same, or code that forgets
  // to ask passes every check here and cannot sign anybody in against a real
  // database — which is exactly what happened.
  const { store } = await withUsers();
  const plain = await store.findOne('users', { email: 'super@avmsmiles.com' });
  assert.ok(plain, 'the user is still found');
  assert.ok(!('password_hash' in plain), 'an ordinary read must not carry the hash');

  const asked = await store.findOne('users', { email: 'super@avmsmiles.com' }, { secret: true });
  assert.ok(asked.password_hash, 'asking by name must carry the hash');

  const { rows } = await store.find('users', {});
  for (const row of rows) assert.ok(!('password_hash' in row), 'a list must never carry the hash');
});

test('a login that would see nothing is refused rather than created', async () => {
  const { app } = await withUsers();
  const { body } = await signIn(app, 'admin@avmsmiles.com', 'CorrectHorse99');
  const as = body.access_token;

  // Scope fails closed, so these logins would open onto an empty portal.
  const partner = await call(app, 'POST', '/api/users', {
    as, body: { name: 'A Partner', email: 'p@example.com', role: 'partner' },
  });
  assert.equal(partner.status, 400);
  assert.match(partner.body.error, /needs the partner account/);

  const head = await call(app, 'POST', '/api/users', {
    as, body: { name: 'A Head', email: 'h@avmsmiles.com', role: 'sales_head' },
  });
  assert.match(head.body.error, /at least one territory/);

  const op = await call(app, 'POST', '/api/users', {
    as, body: { name: 'An Operator', email: 'o@avmsmiles.com', role: 'operator' },
  });
  assert.match(op.body.error, /at least one station/);
});

test('a role that is not a login cannot be created', async () => {
  const { app } = await withUsers();
  const { body } = await signIn(app, 'admin@avmsmiles.com', 'CorrectHorse99');
  for (const role of ['dentist', 'clinic_staff', 'patient', 'distributor']) {
    const r = await call(app, 'POST', '/api/users', {
      as: body.access_token,
      body: { name: 'X', email: `${role}@example.com`, role },
    });
    assert.equal(r.status, 400, `${role} was accepted as a login`);
  }
});

test('a partner cannot create users at all', async () => {
  const { app } = await withUsers();
  const { body } = await signIn(app, 'coastal@example.com', 'CorrectHorse99');
  const r = await call(app, 'POST', '/api/users', {
    as: body.access_token,
    body: { name: 'My Receptionist', email: 'r@example.com', role: 'partner', partner_id: 'p-coastal' },
  });
  // A channel partner has no access to the access area at all, and scope does
  // not reach the users collection, so there is nothing here to be forbidden
  // from: 404.
  assert.equal(r.status, 404);
});

// --- reserved permissions -------------------------------------------------

test('a reserved permission cannot be granted, even by Super Admin', async () => {
  const { app } = await withUsers();
  const { body } = await signIn(app, 'super@avmsmiles.com', 'CorrectHorse99');
  for (const p of ['roles:update', 'settings:update', 'records:delete']) {
    const r = await call(app, 'POST', '/api/roles/accounts/grant', {
      as: body.access_token,
      body: { permission: p, reason: 'asked for it in a meeting' },
    });
    assert.equal(r.status, 403, `${p} was granted`);
    assert.match(r.body.error, /Super Admin alone/);
  }
});

// --- no delete ------------------------------------------------------------

test('a user is disabled, not deleted, and comes back', async () => {
  const { app, store } = await withUsers();
  const { body } = await signIn(app, 'super@avmsmiles.com', 'CorrectHorse99');
  const as = body.access_token;

  const off = await call(app, 'POST', '/api/users/u-02/state', {
    as, body: { to: 'disabled', reason: 'left the company on 28-11-2026' },
  });
  assert.equal(off.status, 200);
  assert.equal(off.body.state, 'disabled');

  // Still there, with the reason, so the audit trail stays readable.
  const still = store._data.users.find((u) => u._id === 'u-02');
  assert.ok(still);
  assert.match(still.state_reason, /left the company/);

  // And cannot sign in.
  assert.equal((await signIn(app, 'admin@avmsmiles.com', 'CorrectHorse99')).status, 401);

  const on = await call(app, 'POST', '/api/users/u-02/state', {
    as, body: { to: 'active', reason: 'came back on contract' },
  });
  assert.equal(on.body.state, 'active');
  assert.equal((await signIn(app, 'admin@avmsmiles.com', 'CorrectHorse99')).status, 200);
});

test('there is no route that deletes a user', async () => {
  const { app } = await withUsers();
  const { body } = await signIn(app, 'super@avmsmiles.com', 'CorrectHorse99');
  const r = await call(app, 'DELETE', '/api/users/u-02', { as: body.access_token });
  assert.ok(r.status === 404 || r.status === 405, `delete answered ${r.status}`);
});

test('an Admin cannot disable another Admin', async () => {
  const { app } = await withUsers();
  const { body } = await signIn(app, 'admin@avmsmiles.com', 'CorrectHorse99');
  const r = await call(app, 'POST', '/api/users/u-02/state', {
    as: body.access_token,
    body: { to: 'disabled', reason: 'testing whether this is possible' },
  });
  assert.equal(r.status, 403);
  assert.match(r.body.error, /at or above their own level/);
});

// --- the user list --------------------------------------------------------

test('the user list never carries a password hash', async () => {
  const { app } = await withUsers();
  const { body } = await signIn(app, 'admin@avmsmiles.com', 'CorrectHorse99');
  const r = await call(app, 'GET', '/api/users', { as: body.access_token });
  assert.equal(r.status, 200);
  assert.ok(r.body.rows.length >= 4);
  for (const row of r.body.rows) {
    assert.ok(!('password_hash' in row), 'a hash came back in the list');
  }
});

// --- accepting an invitation ---------------------------------------------
// A new login is created `invited` and sign-in used to ask for `active`,
// which nothing made anybody. Every account the portal created was handed a
// temporary password it could never use.

test('a new user can sign in with the temporary password they were given', async () => {
  const { app, store } = await withUsers();
  const { body } = await signIn(app, 'admin@avmsmiles.com', 'CorrectHorse99');

  const made = await call(app, 'POST', '/api/users', {
    as: body.access_token,
    body: { name: 'New Planner', email: 'planner@avmsmiles.com', role: 'planner' },
  });
  assert.equal(made.status, 201);
  assert.equal(store._data.users.find((u) => u.email === 'planner@avmsmiles.com').state, 'invited');

  const first = await signIn(app, 'planner@avmsmiles.com', made.body.temporary_password);
  assert.equal(first.status, 200, 'an invited user could not use their invitation');
  assert.equal(first.body.must_change_password, true);

  // Using the invitation is what accepts it.
  const row = store._data.users.find((u) => u.email === 'planner@avmsmiles.com');
  assert.equal(row.state, 'active');
  assert.ok(store.events.some((e) => e.action === 'user.invited'));
});

test('a wrong password does not accept somebody else\'s invitation', async () => {
  const { app, store } = await withUsers();
  const { body } = await signIn(app, 'admin@avmsmiles.com', 'CorrectHorse99');
  await call(app, 'POST', '/api/users', {
    as: body.access_token,
    body: { name: 'New Planner', email: 'planner@avmsmiles.com', role: 'planner' },
  });

  const guess = await signIn(app, 'planner@avmsmiles.com', 'NotTheOne99');
  assert.equal(guess.status, 401);
  assert.equal(store._data.users.find((u) => u.email === 'planner@avmsmiles.com').state, 'invited');
});

test('a disabled user is still refused, invitation or not', async () => {
  const { app } = await withUsers();
  const r = await signIn(app, 'gone@avmsmiles.com', 'CorrectHorse99');
  assert.equal(r.status, 401);
});

// --- resetting a password -------------------------------------------------
// Nothing anywhere keeps the plain text, so a forgotten password is replaced
// rather than looked up.

test('a password is reset and the new one is said once', async () => {
  const { app, store } = await withUsers();
  const { body } = await signIn(app, 'super@avmsmiles.com', 'CorrectHorse99');

  const r = await call(app, 'POST', '/api/users/u-02/password-reset', {
    as: body.access_token, body: { reason: 'Forgot it before the Monday meeting' },
  });
  assert.equal(r.status, 200);
  const temp = r.body.temporary_password;
  assert.ok(temp && temp.length === 16);

  // The old one is gone and the new one works.
  assert.equal((await signIn(app, 'admin@avmsmiles.com', 'CorrectHorse99')).status, 401);
  const back = await signIn(app, 'admin@avmsmiles.com', temp);
  assert.equal(back.status, 200);
  assert.equal(back.body.must_change_password, true);

  // Stored nowhere, logged nowhere, and the reason is in the trail instead.
  assert.ok(!JSON.stringify(store._data.users).includes(temp));
  assert.ok(!JSON.stringify(store.events).includes(temp));
  const event = store.events.find((e) => e.action === 'user.password_reset');
  assert.match(event.reason, /Monday meeting/);
});

test('a reset unlocks an account that locked itself out', async () => {
  const { app, store } = await withUsers();
  for (let i = 0; i < 5; i += 1) await signIn(app, 'admin@avmsmiles.com', 'wrong');
  assert.ok(store._data.users.find((u) => u._id === 'u-02').locked_until);

  const { body } = await signIn(app, 'super@avmsmiles.com', 'CorrectHorse99');
  const r = await call(app, 'POST', '/api/users/u-02/password-reset', {
    as: body.access_token, body: { reason: 'Locked out after five tries' },
  });
  assert.equal(r.status, 200);

  // Otherwise the reset would not work for another fifteen minutes, which is
  // the whole reason somebody asked for it.
  const back = await signIn(app, 'admin@avmsmiles.com', r.body.temporary_password);
  assert.equal(back.status, 200);
});

test('a reset ends every session that person had open', async () => {
  const { app } = await withUsers();
  const theirs = await signIn(app, 'admin@avmsmiles.com', 'CorrectHorse99');
  const { body } = await signIn(app, 'super@avmsmiles.com', 'CorrectHorse99');

  await call(app, 'POST', '/api/users/u-02/password-reset', {
    as: body.access_token, body: { reason: 'Password may have been seen' },
  });

  // The usual reason for a reset is that somebody else may have the old
  // password, so leaving their sessions alive defeats it.
  const refreshed = await call(app, 'POST', '/api/session/refresh', {
    body: { refresh_token: theirs.body.refresh_token },
  });
  assert.equal(refreshed.status, 401);
});

test('the level rule applies to a reset: an Admin cannot reset a Super Admin', async () => {
  const { app } = await withUsers();
  const { body } = await signIn(app, 'admin@avmsmiles.com', 'CorrectHorse99');

  // Resetting somebody's password is taking their account, so it is bounded
  // exactly like changing their role.
  const r = await call(app, 'POST', '/api/users/u-01/password-reset', {
    as: body.access_token, body: { reason: 'Trying it on' },
  });
  assert.equal(r.status, 403);
});

test('nobody resets their own password this way', async () => {
  const { app } = await withUsers();
  const { body } = await signIn(app, 'super@avmsmiles.com', 'CorrectHorse99');
  const r = await call(app, 'POST', '/api/users/u-01/password-reset', {
    as: body.access_token, body: { reason: 'Resetting my own password' },
  });
  assert.equal(r.status, 403);
});

test('a disabled login is not woken up by a reset', async () => {
  const { app } = await withUsers();
  const { body } = await signIn(app, 'super@avmsmiles.com', 'CorrectHorse99');

  // Handing out a working credential for an account somebody turned off on
  // purpose is how a leaver gets back in.
  const r = await call(app, 'POST', '/api/users/u-99/password-reset', {
    as: body.access_token, body: { reason: 'They asked nicely' },
  });
  assert.equal(r.status, 409);
  assert.match(r.body.error, /disabled/);
});

test('a partner cannot reset anybody', async () => {
  const { app } = await withUsers();
  const { body } = await signIn(app, 'coastal@example.com', 'CorrectHorse99');
  const r = await call(app, 'POST', '/api/users/u-02/password-reset', {
    as: body.access_token, body: { reason: 'Why not' },
  });
  assert.ok([403, 404].includes(r.status), r.status);
});
