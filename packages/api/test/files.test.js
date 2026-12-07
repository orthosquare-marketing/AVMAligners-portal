// Uploading records, and everything the portal refuses.
//
// Six places said "file" and stored a string. These are the checks that say
// the bytes now actually go somewhere, come back unchanged, stay inside the
// scope of whatever they hang off, and do not fill a 512 MB database.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';

import { portal, call, upload, download, SEED } from './harness.js';

// A JPEG's first bytes, then filler. Real enough to be a real upload.
const jpeg = (size = 2048) => Buffer.concat([
  Buffer.from([0xff, 0xd8, 0xff, 0xe0]),
  Buffer.alloc(Math.max(0, size - 4), 0x7a),
]);

const seed = () => portal({
  seed: {
    ...SEED,
    files: [],
    boxes: [
      { _id: 'bx-1', ref: 'BX-0001', case_id: 'c-869', partner_id: 'p-coastal',
        state: 'building', set_from: 1, set_to: 10, packaging_type: 'standard',
        created_at: new Date(), created_by: 'u-16' },
    ],
  },
});

test('a photograph is uploaded, stored and read back byte for byte', async () => {
  const { app, store } = seed();
  const bytes = jpeg(4096);

  const up = await upload(app, '/api/files?kind=record&of=c-884', {
    as: 'partnerA',
    bytes,
    filename: 'intraoral-upper.jpg',
    contentType: 'image/jpeg',
    note: 'upper arch',
  });
  assert.equal(up.status, 201, JSON.stringify(up.body));
  assert.equal(up.body.kind, 'record');
  assert.equal(up.body.size_bytes, bytes.length);
  assert.equal(up.body.note, 'upper arch');
  assert.equal(up.body.state, 'uploaded');

  // The hash is computed as the bytes go past, so this is what proves what
  // is stored is what was sent.
  assert.equal(up.body.sha256, createHash('sha256').update(bytes).digest('hex'));

  const back = await download(app, `/api/files/${up.body._id}/content`, { as: 'partnerA' });
  assert.equal(back.status, 200);
  assert.ok(back.bytes.equals(bytes), 'what came back was not what went in');
  assert.match(back.disposition, /attachment/);

  assert.ok(store.events.some((e) => e.action === 'file.upload'));
});

test('a file belongs to its case, not to whoever knows its id', async () => {
  const { app } = seed();
  const up = await upload(app, '/api/files?kind=record&of=c-884', {
    as: 'partnerA', bytes: jpeg(), filename: 'ceph.jpg', contentType: 'image/jpeg',
  });
  assert.equal(up.status, 201);

  // Northline has the id now. It still cannot have the photograph: a file
  // inherits the scope of its parent, and nothing is reachable by id alone.
  const theirs = await download(app, `/api/files/${up.body._id}/content`, { as: 'partnerB' });
  assert.equal(theirs.status, 404);

  const listed = await call(app, 'GET', '/api/files', { as: 'partnerB' });
  assert.equal(listed.body.rows.length, 0);
});

test('nothing is uploaded against a case the uploader cannot see', async () => {
  const { app } = seed();
  // c-877 is Northline's.
  const up = await upload(app, '/api/files?kind=record&of=c-877', {
    as: 'partnerA', bytes: jpeg(), filename: 'not-mine.jpg', contentType: 'image/jpeg',
  });
  assert.equal(up.status, 404);
});

test('a kind the portal does not have is refused before anything is read', async () => {
  const { app } = seed();
  const up = await upload(app, '/api/files?kind=xray_of_my_car&of=c-884', {
    as: 'partnerA', bytes: jpeg(), filename: 'car.jpg', contentType: 'image/jpeg',
  });
  assert.equal(up.status, 400);
  assert.match(up.body.error, /no kind of file/i);
});

test('a photograph cannot be a video, whatever it is called', async () => {
  const { app } = seed();
  const up = await upload(app, '/api/files?kind=record&of=c-884', {
    as: 'partnerA',
    bytes: jpeg(),
    filename: 'looks-like-a-photo.jpg',
    contentType: 'video/mp4',
  });
  assert.equal(up.status, 415);
  assert.match(up.body.error, /cannot be a video/);
});

test('a file over its cap is cut off and nothing is left behind', async () => {
  const { app, store } = seed();
  // A pack photograph is capped at 15 MB; this is 16.
  const big = jpeg(16 * 1024 * 1024);
  const up = await upload(app, '/api/files?kind=pack_photo&of=bx-1', {
    as: 'dispatch', bytes: big, filename: 'huge.jpg', contentType: 'image/jpeg',
  });
  assert.equal(up.status, 413, JSON.stringify(up.body).slice(0, 200));
  assert.match(up.body.error, /may be up to/);

  // Half a refused file in a 512 MB database is worse than no file.
  assert.equal(store.files._count(), 0, 'a refused upload left bytes behind');
  const listed = await call(app, 'GET', '/api/files', { as: 'super' });
  assert.equal(listed.body.rows.length, 0, 'a refused upload left a record behind');
});

test('an empty file is refused', async () => {
  const { app } = seed();
  const up = await upload(app, '/api/files?kind=record&of=c-884', {
    as: 'partnerA', bytes: Buffer.alloc(0), filename: 'nothing.jpg', contentType: 'image/jpeg',
  });
  assert.equal(up.status, 413);
  assert.match(up.body.error, /empty/);
});

test('a file has to say what it hangs off', async () => {
  const { app } = seed();
  const up = await upload(app, '/api/files?kind=record', {
    as: 'partnerA', bytes: jpeg(), filename: 'orphan.jpg', contentType: 'image/jpeg',
  });
  assert.equal(up.status, 400);
});

// --- what is left ---------------------------------------------------------

test('the screen can ask how much room is left before anybody picks a file', async () => {
  const { app } = seed();
  const { status, body } = await call(app, 'GET', '/api/files/capacity', { as: 'partnerA' });
  assert.equal(status, 200);
  assert.equal(body.level, 'fine');
  assert.ok(body.budget_bytes > 0);
  assert.ok(body.free_bytes > 0);
  // So the screen can say what it will accept rather than finding out after
  // two minutes of a video.
  const record = body.kinds.find((k) => k.key === 'record');
  assert.ok(record.max_bytes > 0);
  assert.ok(record.mime.includes('image/jpeg'));
});

// --- retention ------------------------------------------------------------

test('a file is held by Admin with a reason, and the hold is on the record', async () => {
  const { app } = seed();
  const up = await upload(app, '/api/files?kind=record&of=c-884', {
    as: 'partnerA', bytes: jpeg(), filename: 'keep.jpg', contentType: 'image/jpeg',
  });

  const held = await call(app, 'POST', `/api/files/${up.body._id}/state`, {
    as: 'admin', body: { to: 'held', reason: 'patient complaint under review' },
  });
  assert.equal(held.status, 200, JSON.stringify(held.body));
  assert.equal(held.body.state, 'held');
  assert.match(held.body.hold_reason, /complaint/);
});

test('a hold needs a reason, and is not everybody\'s to place', async () => {
  const { app } = seed();
  const up = await upload(app, '/api/files?kind=record&of=c-884', {
    as: 'partnerA', bytes: jpeg(), filename: 'keep.jpg', contentType: 'image/jpeg',
  });

  const noReason = await call(app, 'POST', `/api/files/${up.body._id}/state`, {
    as: 'admin', body: { to: 'held' },
  });
  assert.equal(noReason.status, 409);

  const notTheirs = await call(app, 'POST', `/api/files/${up.body._id}/state`, {
    as: 'partnerA', body: { to: 'held', reason: 'I would rather you kept it' },
  });
  assert.equal(notTheirs.status, 403);
});

test('expiry takes the bytes and keeps the record of what was there', async () => {
  const { app, store } = seed();
  const up = await upload(app, '/api/files?kind=record&of=c-884', {
    as: 'partnerA', bytes: jpeg(), filename: 'expiring.jpg', contentType: 'image/jpeg',
  });

  await call(app, 'POST', `/api/files/${up.body._id}/state`, {
    as: 'super', body: { to: 'archived' },
  });
  await call(app, 'POST', `/api/files/${up.body._id}/state`, {
    as: 'super', body: { to: 'flagged' },
  });
  const gone = await call(app, 'POST', `/api/files/${up.body._id}/state`, {
    as: 'super', body: { to: 'expired' },
  });
  assert.equal(gone.status, 200);
  assert.ok(gone.body.bytes_removed_at);

  // The bytes are gone from storage...
  assert.equal(store.files._count(), 0);

  // ...and the record of what was uploaded, by whom and when is not, because
  // that is part of the case history and only the file itself expires.
  const still = await call(app, 'GET', '/api/files', { as: 'partnerA' });
  assert.equal(still.body.rows.length, 1);
  assert.equal(still.body.rows[0].filename, 'expiring.jpg');

  const fetched = await download(app, `/api/files/${up.body._id}/content`, { as: 'partnerA' });
  assert.equal(fetched.status, 410);
});

// --- the case belongs to the chair ----------------------------------------
// From 03-12-2026 the treating dentist raises the case, uploads the records
// and says when they are complete. The partner keeps the account, the roster
// and the money.

test('the dentist raises the case, and the partner no longer can', async () => {
  const { app } = seed();

  const theirs = await call(app, 'POST', '/api/cases', {
    as: 'dentist',
    body: { patient_id: 'pt-1', supply_type: 'full', product: 'aligner', prescription: 'rx', declaration: true },
  });
  assert.equal(theirs.status, 201, JSON.stringify(theirs.body));
  // The partner comes from the chair, not from a field somebody fills in.
  assert.equal(theirs.body.partner_id, 'p-coastal');
  assert.equal(theirs.body.dentist_id, 'd-1');

  const partners = await call(app, 'POST', '/api/cases', {
    as: 'partnerA',
    body: { patient_id: 'pt-1', supply_type: 'full', product: 'aligner', declaration: true },
  });
  assert.equal(partners.status, 403);
  assert.match(partners.body.error, /Treating Dentist alone/);
});

test('seniority does not buy a case either', async () => {
  const { app } = seed();
  const r = await call(app, 'POST', '/api/cases', {
    as: 'super',
    body: { patient_id: 'pt-1', supply_type: 'full', product: 'aligner', declaration: true },
  });
  assert.equal(r.status, 403);
});

test('a case is not complete until the records are actually there', async () => {
  const { app } = seed();
  const made = await call(app, 'POST', '/api/cases', {
    as: 'dentist',
    body: {
      patient_id: 'pt-1', supply_type: 'full', product: 'aligner', declaration: true,
      rx: {
        chief_concern: 'Spacing, lower arch', aligners_expected: 24, canine_right: 'class_1', canine_left: 'class_1',
        molar_right: 'class_1', molar_left: 'class_1', ipr: 'none', attachments: 'as_needed',
      },
    },
  });
  const ref = made.body.ref;

  // Nothing uploaded: the case cannot say it has its records.
  const early = await call(app, 'POST', `/api/cases/${ref}/state`, {
    as: 'dentist', body: { to: 'records_complete' },
  });
  assert.equal(early.status, 409);
  assert.match(early.body.error, /No records have been uploaded/);

  const up = await upload(app, `/api/files?kind=record&of=${made.body._id}`, {
    as: 'dentist', bytes: jpeg(), filename: 'upper.jpg', contentType: 'image/jpeg',
  });
  assert.equal(up.status, 201, JSON.stringify(up.body));

  const now = await call(app, 'POST', `/api/cases/${ref}/state`, {
    as: 'dentist', body: { to: 'records_complete' },
  });
  assert.equal(now.status, 200, JSON.stringify(now.body));
  assert.equal(now.body.state, 'records_complete');
});

test('a dentist sees their own chair and not the one next door', async () => {
  const { app } = seed();
  const mine = await upload(app, '/api/files?kind=record&of=c-884', {
    as: 'dentist', bytes: jpeg(), filename: 'mine.jpg', contentType: 'image/jpeg',
  });
  assert.equal(mine.status, 201);

  // c-877 is d-9's case, through a different partner entirely.
  const theirs = await upload(app, '/api/files?kind=record&of=c-877', {
    as: 'dentist', bytes: jpeg(), filename: 'theirs.jpg', contentType: 'image/jpeg',
  });
  assert.equal(theirs.status, 404);

  const seen = await call(app, 'GET', '/api/files', { as: 'dentist' });
  assert.ok(seen.body.rows.every((f) => f.dentist_id === 'd-1'));
});

test('the partner can still see the records it is billed for', async () => {
  const { app } = seed();
  await upload(app, '/api/files?kind=record&of=c-884', {
    as: 'dentist', bytes: jpeg(), filename: 'upper.jpg', contentType: 'image/jpeg',
  });
  const seen = await call(app, 'GET', '/api/files?case_id=c-884', { as: 'partnerA' });
  assert.equal(seen.status, 200);
  assert.ok(seen.body.rows.length >= 1, 'the partner lost sight of its own case');
});

test('a dentist reads their own patient\'s clinical record unmasked', async () => {
  const { app } = seed();
  // A clinician reading their own patient's prescription through a mask is
  // the sharpest sign the role was bolted on rather than let in.
  const { body } = await call(app, 'GET', '/api/cases/AVM-2026-0884', { as: 'dentist' });
  assert.equal(body.prescription, 'rx-884');
  assert.notEqual(body.prescription, '••••');
});

test('the factory still sees no clinical content', async () => {
  const { app } = seed();
  // Production Head reads cases — it has to, to schedule them — and still
  // gets no prescription. Quality has no access to cases at all.
  const { body } = await call(app, 'GET', '/api/cases/AVM-2026-0884', { as: 'prodHead' });
  assert.equal(body.prescription, '••••');

  const quality = await call(app, 'GET', '/api/cases/AVM-2026-0884', { as: 'quality' });
  assert.equal(quality.status, 403);
});

test('an upload waits for the bytes to land before it answers', async () => {
  // The fast in-memory store resolved in the same tick, so the parser
  // finishing and the write finishing were indistinguishable — and against a
  // real GridFS the parser won, so every upload came back "No file was
  // attached". A store that takes a moment is the only way to tell them
  // apart, which is why this one does.
  const { app } = portal({ slowFiles: 60, seed: { ...SEED, files: [] } });
  const bytes = jpeg(4096);

  const up = await upload(app, '/api/files?kind=record&of=c-884', {
    as: 'dentist', bytes, filename: 'slow.jpg', contentType: 'image/jpeg',
  });
  assert.equal(up.status, 201, JSON.stringify(up.body));
  assert.equal(up.body.size_bytes, bytes.length);

  const back = await download(app, `/api/files/${up.body._id}/content`, { as: 'dentist' });
  assert.ok(back.bytes.equals(bytes));
});

// A file is authorised in the area of the thing it hangs off.
//
// CLAUDE.md has said so all along and the file scope did not do it: every
// collection a role reaches gets that role's one scope query, and a planner's
// query asks a case-shaped question — "assigned to me, or in a planning
// state" — that no file has ever answered. So the planner, whose whole job is
// to look at what the dentist uploaded, got an empty drawer, while the
// timeline beside it counted "1 records" correctly off the same rows.
//
// Found on 07-12-2026 by walking the dentist and the planner as a pair: she
// uploaded a photograph, he opened the case, and there was nothing there.
test('the planner reads the records on a case in their queue', async () => {
  const { app, store } = portal();

  store._data.files.push({
    _id: 'f-rec-1', kind: 'record', state: 'present',
    filename: 'sample-intraoral.png', content_type: 'image/png', size_bytes: 7832,
    case_id: 'c-884', partner_id: 'p-coastal', dentist_id: 'd-1',
    created_at: new Date(), created_by: 'u-22',
  });
  // c-884 is `created`; the planner's queue is records_complete or
  // in_planning, so move it the way the dentist would.
  const c = store._data.cases.find((x) => x._id === 'c-884');
  c.state = 'records_complete';

  const theirs = await call(app, 'GET', '/api/files?case_id=c-884&limit=20', { as: 'planner' });
  assert.equal(theirs.status, 200, JSON.stringify(theirs.body));
  const names = theirs.body.rows.map((f) => f.filename);
  assert.ok(names.includes('sample-intraoral.png'),
    `the planner cannot see the records the dentist uploaded — got ${JSON.stringify(names)}`);
  // And only that case's drawer: reading through the parent must not become
  // a way to read everybody's.
  for (const f of theirs.body.rows) {
    assert.equal(String(f.case_id), 'c-884', `${f.filename} belongs to another case`);
  }
});

test('and cannot read the records on a case that is not theirs to plan', async () => {
  const { app, store } = portal();
  store._data.files.push({
    _id: 'f-rec-2', kind: 'record', state: 'present',
    filename: 'another-patient.png', content_type: 'image/png', size_bytes: 7832,
    case_id: 'c-869', partner_id: 'p-coastal', dentist_id: 'd-1',
    created_at: new Date(), created_by: 'u-22',
  });
  // c-869 is `approved` — past planning and not in their queue.
  const r = await call(app, 'GET', '/api/files?case_id=c-869&limit=20', { as: 'planner' });
  assert.equal(r.status, 404, JSON.stringify(r.body));

  // Out of scope reads as absent, never as refused: a 403 would confirm the
  // case exists.
  assert.match(r.body.error, /not found/i);
});

test('and the bytes behind a row the planner can see are not refused', async () => {
  // Two doors into the same drawer have to agree. The list reads through the
  // parent; if the content route kept the strict file scope the planner would
  // be shown a row and then refused what is behind it.
  const { app, store } = portal();
  const c = store._data.cases.find((x) => x._id === 'c-884');
  c.state = 'records_complete';
  store._data.files.push({
    _id: 'f-rec-3', kind: 'record', state: 'present',
    filename: 'sample-intraoral.png', content_type: 'image/png', size_bytes: 7832,
    case_id: 'c-884', partner_id: 'p-coastal', dentist_id: 'd-1',
    created_at: new Date(), created_by: 'u-22',
  });

  const listed = await call(app, 'GET', '/api/files?case_id=c-884&limit=20', { as: 'planner' });
  assert.ok(listed.body.rows.some((f) => f._id === 'f-rec-3'));

  const bytes = await call(app, 'GET', '/api/files/f-rec-3/content', { as: 'planner', raw: true });
  assert.notEqual(bytes.status, 404,
    'the planner was shown the record and then refused the file itself');

  // And a file on a case outside their queue is still not theirs.
  store._data.files.push({
    _id: 'f-rec-4', kind: 'record', state: 'present',
    filename: 'another.png', content_type: 'image/png', size_bytes: 10,
    case_id: 'c-877', partner_id: 'p-northline', dentist_id: 'd-9',
    created_at: new Date(), created_by: 'u-22',
  });
  const other = store._data.cases.find((x) => x._id === 'c-877');
  other.state = 'approved';
  const no = await call(app, 'GET', '/api/files/f-rec-4/content', { as: 'planner', raw: true });
  assert.equal(no.status, 404, 'a planner reached a file on a case that is not theirs');
});

// --- an upload that is not an upload --------------------------------------
//
// Found on 07-12-2026 walking the fifty flows: a script posting raw bytes
// instead of a form made busboy throw from its own constructor, which came
// back as a 500 and the words "Something went wrong" — six times in a row,
// with nothing in the answer to say what was wrong with the request.
//
// A 500 for a malformed request is wrong twice over. It reads as the portal
// being broken when it is the caller that is, and it gives the caller
// nothing to act on. Every other refusal in this file carries a reason.

test('an upload that is not a form is refused, and says so', async () => {
  const { app } = seed();
  const { createServer } = await import('node:http');
  const server = createServer(app);
  await new Promise((r) => server.listen(0, r));
  const { port } = server.address();

  try {
    const res = await fetch(
      `http://127.0.0.1:${port}/api/files?kind=record&of=c-884`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/pdf', authorization: 'Bearer partnerA' },
        body: Buffer.alloc(64, 7),
      },
    );
    const body = await res.json().catch(() => ({}));

    assert.equal(res.status, 400, `answered ${res.status}: ${JSON.stringify(body)}`);
    assert.equal(body.code, 'NOT_MULTIPART');
    // The reason names what was wanted and what arrived, so the caller can
    // fix it without reading this file.
    assert.match(body.error, /multipart/i);
    assert.match(body.error, /application\/pdf/);
  } finally {
    await new Promise((r) => server.close(r));
  }
});
