// The seat header, and what happens when a seat is taken away.
//
// Both halves of this are paths nobody exercises by hand. The header is sent
// on every request, so it is easy to believe it is there; and a seat being
// withdrawn mid-session is the kind of thing that happens once, to one
// person, on a Tuesday, and locks them out of the portal with no way back.

import test from 'node:test';
import assert from 'node:assert/strict';

import { api, setSeat, getSeat, setTokens } from '../src/api.js';

/** A fetch that records what it was asked and answers from a script. */
function stubFetch(answers) {
  const calls = [];
  globalThis.fetch = async (url, opt) => {
    calls.push({ url, headers: opt?.headers ?? {} });
    const a = answers[Math.min(calls.length - 1, answers.length - 1)];
    return {
      ok: a.status < 400,
      status: a.status,
      json: async () => a.body ?? {},
      clone: () => ({ json: async () => a.body ?? {} }),
    };
  };
  return calls;
}

const ok = { status: 200, body: { fine: true } };

test('the seat rides on every request once it is set', async () => {
  setTokens({ access_token: 'tok' });
  setSeat('dentist');
  const calls = stubFetch([ok]);

  await api('GET', '/cases');
  assert.equal(calls[0].headers['x-seat'], 'dentist');
  setSeat(null);
});

test('no seat, no header — an ordinary login looks exactly as it did', async () => {
  setTokens({ access_token: 'tok' });
  setSeat(null);
  const calls = stubFetch([ok]);

  await api('GET', '/cases');
  assert.equal('x-seat' in calls[0].headers, false);
});

test('the seat is not sent to the session endpoints', async () => {
  // Signing in happens before there is a login to have seats, and a stale
  // seat left by the last person at this browser would be refused and read
  // as a wrong password.
  setSeat('dentist');
  const calls = stubFetch([ok]);

  await api('POST', '/session/sign-in', { email: 'a@b.test' });
  assert.equal('x-seat' in calls[0].headers, false);
  setSeat(null);
});

test('a seat that has been taken away is dropped and the request retried', async () => {
  setTokens({ access_token: 'tok' });
  setSeat('dentist');
  const calls = stubFetch([
    { status: 403, body: { error: 'This login has no Treating Dentist seat.' } },
    ok,
  ]);

  const out = await api('GET', '/me');
  assert.deepEqual(out, { fine: true });
  assert.equal(calls.length, 2, 'it should have tried again');
  assert.equal(calls[0].headers['x-seat'], 'dentist');
  assert.equal('x-seat' in calls[1].headers, false, 'and without the seat');
  assert.equal(getSeat(), null, 'so a reload does not put her back in it');
});

test('any other refusal is passed through untouched', async () => {
  // The recovery must not swallow an ordinary 403. A partner told they may
  // not approve a plan should read that sentence, not have the portal retry
  // quietly and show them something else.
  setTokens({ access_token: 'tok' });
  setSeat('dentist');
  const calls = stubFetch([
    { status: 403, body: { error: 'Channel Partner may only read approval.' } },
  ]);

  await assert.rejects(
    () => api('POST', '/plans/pl-1/state', { to: 'approved' }),
    /may only read approval/,
  );
  assert.equal(calls.length, 1, 'no retry');
  assert.equal(getSeat(), 'dentist', 'and the seat is left alone');
  setSeat(null);
});
