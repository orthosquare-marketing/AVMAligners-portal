// Getting a paper signed, through Leegality.
//
// The two papers an account cannot go live without are the agreement and
// the NDA. They were strings on the partner record, and `documents_complete`
// passed the moment somebody typed into them. These tests are about the
// difference: the guard now passes on a signed PDF that is in the file
// store, and only on that.
//
// The rest are the ways a signature goes wrong — a callback nobody signed,
// one for a document we never sent, one that arrives twice, a draft
// belonging to another partner, a paper sent out twice at once.

import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';

import { macFits, memoryLeegality } from '../src/leegality.js';
import { portal, call, SEED } from './harness.js';

// The shared seed carries cases but no partner accounts, and every test
// here is about a partner's papers.
const PARTNERS = [
  {
    _id: 'p-coastal', ref: 'CP-0001', name: 'Coastal Dental Supplies',
    type: 'distributor', white_label: false, territory: 'south', city: 'Chennai',
    state: 'in_onboarding', gstin: '33AAAAA0000A1Z5', credit_limit_paise: 0,
    created_at: new Date('2026-11-10'), created_by: 'u-06', owner_id: 'u-06',
  },
  {
    _id: 'p-northline', ref: 'CP-0002', name: 'Northline Dental',
    type: 'distributor', white_label: false, territory: 'west', city: 'Pune',
    state: 'in_onboarding', gstin: '27BBBBB0000B1Z5', credit_limit_paise: 0,
    created_at: new Date('2026-11-05'), created_by: 'u-06', owner_id: 'u-06',
  },
];

async function withDraft() {
  const made = portal({ seed: { ...SEED, partners: PARTNERS.map((p) => ({ ...p })) } });
  const { store, files } = made;
  const partner = store._data.partners[0];

  // A draft sitting against this partner, as the upload path leaves it:
  // a row in files, and bytes in the store behind it.
  const { Readable } = await import('node:stream');
  const written = await files.put('f-draft', Readable.from(Buffer.from('%PDF-1.4 draft\n')), {
    filename: 'agreement.pdf', contentType: 'application/pdf',
    metadata: { kind: 'partner_doc', partner_id: 'p-coastal' },
  });
  await store.insert('files', {
    _id: 'f-draft', kind: 'partner_doc', filename: 'agreement.pdf',
    content_type: 'application/pdf', size_bytes: written.size, sha256: written.sha256,
    partner_id: String(partner._id), case_id: null, dentist_id: null,
    state: 'uploaded', state_changed_at: new Date(), state_changed_by: 'u-02',
    created_at: new Date(), created_by: 'u-02',
  });

  return { ...made, partner };
}

const send = (app, ref, body) => call(app, 'POST', `/api/partners/${ref}/esign`, {
  as: 'admin',
  body: {
    paper: 'agreement', file_id: 'f-draft',
    signer_name: 'Ms. Coastal Owner', signer_email: 'owner@example.com',
    ...body,
  },
});

const hook = (app, body) => call(app, 'POST', '/api/partners/esign/webhook', { body, raw: true });

// --- the mac --------------------------------------------------------------

test('a callback is believed only where the mac fits', () => {
  const salt = 'private-salt';
  const id = 'doc_123';
  const good = createHmac('sha1', salt).update(id).digest('hex');

  assert.equal(macFits(id, good, salt), true);
  assert.equal(macFits(id, good, 'another-salt'), false);
  assert.equal(macFits('doc_124', good, salt), false, 'a mac for another document fitted');
  assert.equal(macFits(id, '', salt), false);
  assert.equal(macFits(id, good, ''), false, 'no salt configured still verified');
  assert.equal(macFits(id, 'nothex', salt), false);
  assert.equal(macFits(id, good.slice(0, 10), salt), false);
  assert.equal(macFits('', good, salt), false);
});

// --- sending --------------------------------------------------------------

test('a paper goes out, and the trail says what and to whom', async () => {
  const { app, store, partner } = await withDraft();

  const r = await send(app, partner.ref);
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.ok(r.body.document_id);
  assert.equal(r.body.sandbox, true);
  assert.match(r.body.invitees[0].signUrl, /^https:\/\//);

  const row = store._data.partners.find((p) => p.ref === partner.ref).esigns[0];
  assert.equal(row.paper, 'agreement');
  assert.equal(row.state, 'sent');
  assert.ok(!row.file_id, 'a paper that is only sent has no signed file');

  const trail = store.events.filter((e) => e.action === 'partner.esign_sent').at(-1);
  assert.equal(trail.after.paper, 'agreement');
  assert.equal(trail.after.signer, 'Ms. Coastal Owner');
  // The signing URL is a bearer link to a document, and an audit trail is
  // read by more people than the ones who may open it.
  assert.ok(!JSON.stringify(trail).includes('/sign/'), 'the trail carries a signing link');
});

test('one paper is out at a time', async () => {
  const { app, partner } = await withDraft();
  assert.equal((await send(app, partner.ref)).status, 201);

  const again = await send(app, partner.ref);
  assert.equal(again.status, 409);
  assert.equal(again.body.code, 'ALREADY_SENT');
});

test('a draft has to be this partner\'s own paper', async () => {
  const { app, store, partner } = await withDraft();

  // A real file, against somebody else.
  await store.insert('files', {
    _id: 'f-theirs', kind: 'partner_doc', filename: 'other.pdf',
    content_type: 'application/pdf', size_bytes: 10, sha256: 'x',
    partner_id: 'p-northline', case_id: null, dentist_id: null,
    state: 'uploaded', created_at: new Date(), created_by: 'u-02',
  });

  const r = await send(app, partner.ref, { file_id: 'f-theirs' });
  assert.equal(r.status, 404, 'a file belonging to another partner was sent');

  const nothing = await send(app, partner.ref, { file_id: 'no-such-file' });
  assert.equal(nothing.status, 404);
});

test('a signer needs somewhere to be reached', async () => {
  const { app, partner } = await withDraft();
  const r = await call(app, 'POST', `/api/partners/${partner.ref}/esign`, {
    as: 'admin',
    body: { paper: 'agreement', file_id: 'f-draft', signer_name: 'Nobody' },
  });
  assert.equal(r.status, 400);
});

// --- the callback ---------------------------------------------------------

test('an unsigned callback is refused and files nothing', async () => {
  const { app, store, partner } = await withDraft();
  const sent = await send(app, partner.ref);

  const none = await hook(app, JSON.stringify({
    eventType: 'SIGNED', document: { documentId: sent.body.document_id },
  }));
  assert.equal(none.status, 400);

  const forged = await hook(app, JSON.stringify({
    eventType: 'SIGNED',
    document: { documentId: sent.body.document_id },
    mac: createHmac('sha1', 'wrong-salt').update(sent.body.document_id).digest('hex'),
  }));
  assert.equal(forged.status, 400);
  assert.equal(forged.body.error, 'Refused.');

  const p = store._data.partners.find((x) => x.ref === partner.ref);
  assert.equal(p.esigns[0].state, 'sent', 'an unsigned callback marked a paper signed');
  assert.ok(!p.esigns[0].file_id, 'an unsigned callback filed a paper');
});

test('a signed paper is filed, and the account can then go live', async () => {
  const { app, store, leegality, partner } = await withDraft();
  const sent = await send(app, partner.ref);

  const signed = leegality._signedBy({ documentId: sent.body.document_id, inviteeName: 'Ms. Coastal Owner' });
  const r = await hook(app, signed.body);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.paper, 'agreement');

  const p = store._data.partners.find((x) => x.ref === partner.ref);
  assert.equal(p.esigns[0].state, 'signed');
  assert.equal(p.esigns[0].signed_by_name, 'Ms. Coastal Owner');

  // The row carries the signed PDF, and the file is really there with bytes
  // behind it. There is no second field holding the same id: the row is the
  // paper, and the go-live guard counts the rows.
  assert.ok(p.esigns[0].file_id);
  assert.equal(p.agreement, undefined, 'the paper was copied into a field beside its own row');
  const file = store._data.files.find((f) => f._id === p.esigns[0].file_id);
  assert.ok(file, 'the signed paper is not in the file store');
  assert.equal(file.kind, 'partner_doc');
  assert.equal(file.content_type, 'application/pdf');
  assert.ok(file.size_bytes > 0);

  const trail = store.events.filter((e) => e.action === 'partner.esign_signed').at(-1);
  assert.equal(trail.actor_role, 'gateway', 'a colleague was named for a signature they did not witness');
  assert.match(trail.actor_name, /Leegality/);
});

test('a callback arriving twice files one copy', async () => {
  const { app, store, leegality, partner } = await withDraft();
  const sent = await send(app, partner.ref);
  const signed = leegality._signedBy({ documentId: sent.body.document_id });

  await hook(app, signed.body);
  const files = store._data.files.length;

  const again = await hook(app, signed.body);
  assert.equal(again.status, 200);
  assert.equal(again.body.already, true);
  assert.equal(store._data.files.length, files, 'a replay filed the paper twice');
});

test('a callback for a document we never sent is not filed against anybody', async () => {
  const { app, store, leegality } = await withDraft();
  const body = JSON.stringify({
    eventType: 'SIGNED',
    document: { documentId: 'doc_someone_else' },
    mac: createHmac('sha1', leegality._salt).update('doc_someone_else').digest('hex'),
  });

  const r = await hook(app, body);
  assert.equal(r.status, 200, 'Leegality would keep retrying');
  assert.match(r.body.ignored, /no paper of ours/);

  const trail = store.events.filter((e) => e.action === 'partner.esign_unknown').at(-1);
  assert.ok(trail, 'an unknown document left no trace');
  assert.equal(trail.entity_ref, 'doc_someone_else');
});

test('an event that is not a signature changes nothing', async () => {
  const { app, store, leegality, partner } = await withDraft();
  const sent = await send(app, partner.ref);
  const body = JSON.stringify({
    eventType: 'REJECTED',
    document: { documentId: sent.body.document_id },
    mac: createHmac('sha1', leegality._salt).update(sent.body.document_id).digest('hex'),
  });

  const r = await hook(app, body);
  assert.equal(r.status, 200);
  assert.match(r.body.ignored, /REJECTED/);
  const p = store._data.partners.find((x) => x.ref === partner.ref);
  assert.equal(p.esigns[0].state, 'sent');
});

// --- when no webhook ever comes -------------------------------------------

test('a paper can be collected by asking, when nothing was told to us', async () => {
  const { app, store, leegality, partner } = await withDraft();
  const sent = await send(app, partner.ref);

  // Nothing is signed yet: asking finds nothing and says so rather than
  // failing.
  const early = await call(app, 'POST', `/api/partners/${partner.ref}/esign/check`, { as: 'admin' });
  assert.equal(early.status, 200);
  assert.equal(early.body.checked, 1);
  assert.deepEqual(early.body.signed, []);

  // Signed at Leegality, with no webhook delivered to us at all.
  leegality._signedBy({ documentId: sent.body.document_id });

  const now = await call(app, 'POST', `/api/partners/${partner.ref}/esign/check`, { as: 'admin' });
  assert.equal(now.status, 200);
  assert.equal(now.body.signed.length, 1);
  assert.equal(now.body.signed[0].paper, 'agreement');

  const p = store._data.partners.find((x) => x.ref === partner.ref);
  assert.equal(p.esigns[0].state, 'signed');
  assert.ok(p.esigns[0].file_id, 'the collected paper was not filed against its row');
  assert.equal(p.esigns[0].state, 'signed');
});

// --- not set up -----------------------------------------------------------

test('with no keys, every route says so rather than half working', async () => {
  const { app, partner } = await withDraft();
  app.locals.leegality = null;

  assert.equal((await send(app, partner.ref)).status, 503);
  assert.equal(
    (await call(app, 'POST', `/api/partners/${partner.ref}/esign/check`, { as: 'admin' })).status,
    503,
  );
  assert.equal((await hook(app, '{}')).status, 503);
});

test('a gateway with no salt is not configured at all', () => {
  // No salt means Leegality sends no mac, which means a callback cannot be
  // told from anybody else's. Refusing to run is the only safe answer.
  const bare = memoryLeegality({ salt: '' });
  assert.equal(bare.signed('doc_1', 'anything'), false);
});
