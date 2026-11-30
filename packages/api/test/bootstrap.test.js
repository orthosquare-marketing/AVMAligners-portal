import { test } from 'node:test';
import assert from 'node:assert/strict';

import { bootstrapFirstUser } from '../src/bootstrap.js';
import { checkPassword } from '../src/auth.js';

// A stand-in for the User model: just enough of it to count and to create.
const users = (startWith = []) => {
  const rows = [...startWith];
  return {
    rows,
    countDocuments: async () => rows.length,
    create: async (doc) => { rows.push(doc); return doc; },
  };
};

const withEnv = async (env, fn) => {
  const before = { ...process.env };
  Object.assign(process.env, env);
  try { return await fn(); } finally {
    for (const k of Object.keys(env)) delete process.env[k];
    Object.assign(process.env, before);
  }
};

test('it makes the first Super Admin from the host settings', async () => {
  const User = users();
  const trail = [];
  const out = await withEnv({
    SEED_EMAIL: 'Gaurav@AVMSmiles.com ',
    SEED_PASSWORD: 'a-long-enough-one',
    SEED_NAME: 'Gaurav Kudalkar',
  }, () => bootstrapFirstUser({ User, audit: async (e) => trail.push(e), release: 'test' }));

  assert.equal(out.done, true);
  const [made] = User.rows;
  assert.equal(made.email, 'gaurav@avmsmiles.com', 'the address is lowercased and trimmed');
  assert.equal(made.role, 'super_admin');
  assert.equal(made.state, 'active');
  // They chose the password themselves, so there is no temporary one to force
  // a change of.
  assert.equal(made.must_change_password, false);
  assert.equal(trail.length, 1, 'making the first account goes in the trail');
  assert.equal(trail[0].action, 'user.create');
});

test('the password is stored as a hash and the plain one is kept nowhere', async () => {
  const User = users();
  await withEnv({ SEED_EMAIL: 'a@b.test', SEED_PASSWORD: 'a-long-enough-one' },
    () => bootstrapFirstUser({ User, audit: async () => {}, release: 'test' }));

  const [made] = User.rows;
  assert.ok(made.password_hash, 'there is a hash');
  assert.notEqual(made.password_hash, 'a-long-enough-one', 'it is not the password itself');
  assert.ok(await checkPassword('a-long-enough-one', made.password_hash), 'and it is the right hash');
  // Nothing on the record repeats the password in any other field.
  for (const [k, v] of Object.entries(made)) {
    if (k === 'password_hash') continue;
    assert.notEqual(v, 'a-long-enough-one', `${k} carries the password`);
  }
});

test('it does nothing at all once a user exists', async () => {
  const User = users([{ email: 'someone@avmsmiles.com' }]);
  const out = await withEnv({ SEED_EMAIL: 'other@avmsmiles.com', SEED_PASSWORD: 'a-long-enough-one' },
    () => bootstrapFirstUser({ User, audit: async () => {}, release: 'test' }));

  assert.equal(out.done, false);
  assert.equal(User.rows.length, 1, 'no second account, and no password reset');
});

test('a short password is refused rather than quietly accepted', async () => {
  const User = users();
  const out = await withEnv({ SEED_EMAIL: 'a@b.test', SEED_PASSWORD: 'short' },
    () => bootstrapFirstUser({ User, audit: async () => {}, release: 'test' }));

  assert.equal(out.done, false);
  assert.equal(User.rows.length, 0);
});

test('without the settings it makes nothing and says so', async () => {
  const User = users();
  const out = await bootstrapFirstUser({ User, audit: async () => {}, release: 'test' });
  assert.equal(out.done, false);
  assert.equal(User.rows.length, 0);
});
