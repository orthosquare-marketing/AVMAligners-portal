// Leads arriving from outside.
//
// Written 07-12-2026. Until this, the portal could not receive a lead from
// anywhere: every one was typed in by the call centre, so a Meta lead form,
// a Google form and the website had nowhere to post and the source on a
// lead was whatever the person typing it remembered.
//
// The interesting half is what a caller cannot do. The key says which
// channel, which desk and which territory; the body says who the person is.
// A form that could name its own channel is a form that can make a bought
// cold list look like Meta, and the whole point of recording a source is to
// know which money brought which partner.

import test from 'node:test';
import assert from 'node:assert/strict';

import { portal, call, SEED } from './harness.js';

const seed = () => portal({ outOfPhase: [], seed: { ...SEED, territories: [
  { _id: 'tr-w', name: 'West', period: '2026-Q4', target_paise: 0,
    created_at: new Date('2026-10-01'), created_by: 'u-18' },
] } });

const connect = (app, body = {}) => call(app, 'POST', '/api/lead-sources', {
  as: 'marketing',
  body: { name: 'Meta — aligner partners', source: 'meta_paid', ...body },
});

const post = (app, key, body = {}) => call(app, 'POST', '/api/intake/leads', {
  headers: key ? { 'x-intake-key': key } : {},
  body: {
    name: 'Sample Enquirer',
    phone: '9000000000',
    city: 'Pune',
    contact_consent: true,
    consent_method: 'web_form',
    ...body,
  },
});

test('Marketing connects a source and is given the key once', async () => {
  const { app } = seed();
  const made = await connect(app);
  assert.equal(made.status, 201, JSON.stringify(made.body));
  assert.ok(made.body.key, 'no key was issued');
  assert.match(made.body.ref, /^LS-\d{3}$/);
  assert.equal(made.body.key_last4, made.body.key.slice(-4));

  // And never again. The list carries the last four characters so two keys
  // can be told apart, and nothing else.
  const listed = await call(app, 'GET', '/api/lead-sources', { as: 'marketing' });
  const row = (listed.body.rows ?? []).find((x) => x.ref === made.body.ref);
  assert.ok(row, 'the source is not in the list');
  assert.ok(!row.key, 'the key is readable from the list');
  assert.ok(!row.key_sha256 || row.key_sha256 !== made.body.key, 'the key itself is stored');
});

test('a lead posted with the key arrives with its source on it', async () => {
  const { app } = seed();
  const made = await connect(app, { territory: 'West' });
  const sent = await post(app, made.body.key);
  assert.equal(sent.status, 201, JSON.stringify(sent.body));
  // A yes and nothing else: no reference, no id, nothing to guess with.
  assert.deepEqual(sent.body, { ok: true });

  // And Namrata sees it, with where it came from.
  const seen = await call(app, 'GET', '/api/leads?limit=50', { as: 'programHead' });
  const lead = (seen.body.rows ?? []).find((l) => l.name === 'Sample Enquirer');
  assert.ok(lead, 'the lead did not reach the programme head');
  assert.equal(lead.source, 'meta_paid');
  assert.equal(lead.from_source_ref, made.body.ref);
  assert.equal(lead.territory, 'West');
  assert.equal(lead.desk, 'bizdev');
  assert.equal(lead.state, 'new');
});

test('the body cannot name its own channel, desk or territory', async () => {
  // The fault this guards against: a bought cold list posted through a Meta
  // key and recorded as Meta, or as somebody else's territory.
  const { app } = seed();
  const made = await connect(app, { territory: 'West' });
  const sent = await post(app, made.body.key, {
    source: 'referral_partner', desk: 'sales', territory: 'North',
    owner_id: 'u-05', state: 'won',
  });
  assert.equal(sent.status, 201, JSON.stringify(sent.body));

  const seen = await call(app, 'GET', '/api/leads?limit=50', { as: 'programHead' });
  const lead = (seen.body.rows ?? []).find((l) => l.name === 'Sample Enquirer');
  assert.equal(lead.source, 'meta_paid', 'the body renamed the channel');
  assert.equal(lead.desk, 'bizdev', 'the body chose its own desk');
  assert.equal(lead.territory, 'West', 'the body chose its own territory');
  assert.equal(lead.state, 'new', 'the body set its own state');
  assert.equal(lead.owner_id ?? null, null, 'the body gave the lead an owner');
});

test('no key, a wrong key and a revoked key are all refused the same way', async () => {
  const { app } = seed();
  const made = await connect(app);

  const none = await post(app, null);
  assert.equal(none.status, 401);
  const wrong = await post(app, 'not-a-real-key-at-all');
  assert.equal(wrong.status, 401);
  assert.deepEqual(none.body, wrong.body, 'the two refusals differ, so a caller can tell them apart');

  const off = await call(app, 'POST', `/api/lead-sources/${made.body.ref}/state`, {
    as: 'marketing', body: { to: 'revoked', reason: 'Campaign finished.' },
  });
  assert.equal(off.status, 200, JSON.stringify(off.body));

  const after = await post(app, made.body.key);
  assert.equal(after.status, 401);
  assert.deepEqual(after.body, none.body);
});

test('a lead without consent is refused, however it arrives', async () => {
  // The same rule the typed-in route has. A form that posts leads without
  // consent is exactly where the DPDP Act bites.
  const { app } = seed();
  const made = await connect(app);
  const no = await post(app, made.body.key, { contact_consent: false });
  assert.ok(no.status >= 400, 'a lead with no consent was accepted');
});

test('the desks cannot reach the keys at all', async () => {
  // Issuing a key is Marketing's. The desks work the leads it brings.
  const { app } = seed();
  for (const who of ['bizdev', 'salesMember', 'salesHead']) {
    const r = await call(app, 'GET', '/api/lead-sources', { as: who });
    assert.equal(r.status, 404, `${who} can see the lead source keys`);
  }
  // The programme head looks at what each source has brought in.
  const hers = await call(app, 'GET', '/api/lead-sources', { as: 'programHead' });
  assert.equal(hers.status, 200);
});

test('a caller with no key learns nothing about the form', async () => {
  // The body was validated before the key was checked when this route was
  // first written, so anyone could post an empty object and be handed the
  // field list back — required fields and all. The three refusals below have
  // to be the same refusal.
  const { app } = portal();

  const nothing = await call(app, 'POST', '/api/intake/leads', { body: {} });
  const wrongKey = await call(app, 'POST', '/api/intake/leads', {
    body: { name: 'Sample Dental Depot', contact_consent: true, consent_method: 'web_form' },
    headers: { 'x-intake-key': 'not-a-key' },
  });
  const noKeyGoodBody = await call(app, 'POST', '/api/intake/leads', {
    body: { name: 'Sample Dental Depot', contact_consent: true, consent_method: 'web_form' },
  });

  for (const r of [nothing, wrongKey, noKeyGoodBody]) {
    assert.equal(r.status, 401, JSON.stringify(r.body));
    assert.deepEqual(r.body, { error: 'Refused.' });
  }
  // And nothing in any of them names a field.
  assert.ok(!JSON.stringify(nothing.body).includes('consent'),
    'the refusal tells a caller with no key which fields the form needs');
});

test('and a caller holding a live key is told exactly what the form got wrong', async () => {
  // The other half of the test above: this is what the ordering costs
  // nothing. Whoever holds a live key is the person building the form, and
  // for them a refusal that names the field is the whole point.
  const { app } = portal();
  const made = await connect(app);
  const key = made.body.key;

  const bad = await post(app, key, { contact_consent: false });
  assert.equal(bad.status, 400);
  assert.match(JSON.stringify(bad.body), /contact_consent/,
    'a form holding a live key is not told which field it got wrong');
});
