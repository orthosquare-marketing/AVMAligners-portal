// What may be uploaded, and when the portal has to stop.
//
// Every refusal a person can hit on the upload screen is produced here, with
// no database, no stream and no file: give the rule a kind and a size and
// read the sentence it answers with.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  mayUpload, mayStore, storageState, retentionDue, fileKind,
  FILE_KINDS, STORAGE, SETTINGS,
} from '../src/index.js';

const MB = 1024 * 1024;

test('every kind of file has a cap, a list of types and a sentence', () => {
  for (const [key, k] of Object.entries(FILE_KINDS)) {
    assert.ok(k.max_bytes > 0, `${key} has no cap`);
    assert.ok(k.mime.length > 0, `${key} accepts nothing`);
    assert.ok(k.name?.length > 0, `${key} has no name`);
    assert.ok(k.note?.length > 0, `${key} says nothing about itself`);
  }
});

test('a kind the portal does not have is refused by name', () => {
  const r = fileKind('holiday_photos');
  assert.ok(!r.ok);
  assert.match(r.reason, /no kind of file called holiday_photos/);
});

test('a file over its cap is refused, and the sentence says both numbers', () => {
  const r = mayUpload({ kind: 'pack_photo', bytes: 16 * MB });
  assert.ok(!r.ok);
  // Somebody reading this has to know what to do about it, which means
  // knowing the limit and what they actually sent.
  assert.match(r.reason, /up to 15 MB/);
  assert.match(r.reason, /16 MB/);
});

test('a file of the wrong type is refused whatever it is called', () => {
  const r = mayUpload({ kind: 'record', mime: 'application/x-msdownload' });
  assert.ok(!r.ok);
  assert.match(r.reason, /cannot be a application\/x-msdownload file/);
});

test('an empty file is refused', () => {
  const r = mayUpload({ kind: 'record', bytes: 0 });
  assert.ok(!r.ok);
  assert.match(r.reason, /empty/);
});

test('a video is allowed to be far larger than a photograph', () => {
  assert.ok(mayUpload({ kind: 'video', bytes: 150 * MB, mime: 'video/mp4' }).ok);
  assert.ok(!mayUpload({ kind: 'record', bytes: 150 * MB, mime: 'image/jpeg' }).ok);
});

// --- the 512 MB the whole portal has -------------------------------------

test('storage reports fine, nearly full and full', () => {
  const b = STORAGE.budget_bytes;
  assert.equal(storageState({ used_bytes: b * 0.1 }).level, 'fine');
  assert.equal(storageState({ used_bytes: b * 0.8 }).level, 'nearly_full');
  assert.equal(storageState({ used_bytes: b * 0.95 }).level, 'full');
});

test('a full database refuses the upload and says what would fix it', () => {
  const r = mayStore({ used_bytes: STORAGE.budget_bytes * 0.95 });
  assert.ok(!r.ok);
  // A portal that fills its database stops being able to write its own
  // audit trail, so this refuses early and says which two things help.
  assert.match(r.reason, /removed|tier/);
});

test('a file larger than the room left is refused before it is read', () => {
  // Below the point where everything stops, but with less room than the
  // file needs. Refused on arithmetic rather than on a failed write.
  const r = mayStore({ used_bytes: STORAGE.budget_bytes * 0.85 }, 200 * MB);
  assert.ok(!r.ok);
  assert.match(r.reason, /room left/);
});

test('nearly full still works, and says so', () => {
  const r = mayStore({ used_bytes: STORAGE.budget_bytes * 0.8 }, 1 * MB);
  assert.ok(r.ok);
  assert.equal(r.note?.warning, 'nearly_full');
});

// --- retention, which the settings have promised all along ----------------

const aged = (days) => ({
  state: 'uploaded',
  created_at: new Date(Date.now() - days * 86400000),
});

test('a file is archived, flagged and then deleted on the settings own clock', () => {
  assert.equal(retentionDue(aged(1)), null);
  assert.equal(retentionDue(aged(SETTINGS.scan_archive_days)), 'archived');
  assert.equal(retentionDue(aged(SETTINGS.scan_flag_days)), 'flagged');
  assert.equal(retentionDue(aged(SETTINGS.scan_retention_days)), 'expired');
});

test('a held file is never swept, however old', () => {
  // A hold is a decision somebody made — a complaint, a dispute, a regulator
  // — and no arithmetic overrules it.
  const held = { ...aged(400), state: 'held' };
  assert.equal(retentionDue(held), null);
});

test('a file already expired is left alone', () => {
  assert.equal(retentionDue({ ...aged(400), state: 'expired' }), null);
});
