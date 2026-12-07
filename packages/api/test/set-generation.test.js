// Set generation: an approved plan turned into stage files and handed to the
// floor, and the floor saying it has them.
//
// Gaurav, 07-12-2026, laying out the step that was missing between an
// approval and the factory: "send for printing, and the production team will
// get the notification that particular case has sent for the printing. And
// after receiving file from the production, they should mention that they
// have received the file."

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { portal, call, upload, SEED } from './harness.js';

// pl-3 is approved in the fixtures, which is what this is all gated on.
const seed = () => portal({ seed: { ...SEED } });

const open = async (app, as = 'planner') => call(app, 'POST', '/api/set-generations', {
  as, body: { plan_id: 'pl-3' },
});

test('a planner opens set generation on an approved plan', async () => {
  const { app } = seed();
  const made = await open(app);
  assert.equal(made.status, 201, JSON.stringify(made.body));
  assert.equal(made.body.state, 'generating');
  // The counts come off the plan rather than being retyped: the counts the
  // dentist sealed are the counts to make.
  assert.equal(made.body.upper_count, 40);
  assert.equal(made.body.lower_count, 40);
});

// The rule the whole approval exists to enforce.
test('sets are not generated from an unsealed plan', async () => {
  const { app } = portal({
    seed: {
      ...SEED,
      plans: [
        { _id: 'pl-draft', case_id: 'c-869', case_ref: 'AVM-2026-0869',
          partner_id: 'p-coastal', dentist_id: 'd-1', version: 1,
          state: 'draft', upper_count: 20, lower_count: 20 },
      ],
    },
  });
  const no = await call(app, 'POST', '/api/set-generations', {
    as: 'planner', body: { plan_id: 'pl-draft' },
  });
  assert.equal(no.status, 409, JSON.stringify(no.body));
  assert.match(no.body.error, /has not been sealed/);
});

// Two open generations on one plan is two zips on the floor with no way to
// tell which the trays came off.
test('only one generation is open on a plan at a time', async () => {
  const { app } = seed();
  await open(app);
  const again = await open(app);
  assert.equal(again.status, 409);
  assert.equal(again.body.code, 'ALREADY_OPEN');
});

// Nothing goes to the floor without the files, and the refusal says why.
test('it cannot be sent for printing with no files on it', async () => {
  const { app } = seed();
  const made = await open(app);
  const no = await call(app, 'POST', `/api/set-generations/${made.body.ref}/state`, {
    as: 'planner', body: { to: 'sent_for_printing' },
  });
  assert.equal(no.status, 409, JSON.stringify(no.body));
  assert.match(no.body.error, /Upload the generated sets/);
});

// The whole handover, and the half that could not be seen before: the floor
// saying it has the files.
test('sent for printing, then the floor says it has them', async () => {
  const { app } = seed();
  const made = await open(app);

  const up = await upload(app, '/api/files?kind=set_files&of=pl-3', {
    as: 'planner',
    bytes: Buffer.alloc(2048, 7),
    filename: 'AVM-2026-0869-sets.zip',
    contentType: 'application/zip',
  });
  assert.equal(up.status, 201, JSON.stringify(up.body));

  const sent = await call(app, 'POST', `/api/set-generations/${made.body.ref}/state`, {
    as: 'planner', body: { to: 'sent_for_printing' },
  });
  assert.equal(sent.status, 200, JSON.stringify(sent.body));

  // Production, not the planner, says the files arrived.
  const wrong = await call(app, 'POST', `/api/set-generations/${made.body.ref}/state`, {
    as: 'planner', body: { to: 'received' },
  });
  assert.equal(wrong.status, 403, 'the planner marked their own handover received');

  const got = await call(app, 'POST', `/api/set-generations/${made.body.ref}/state`, {
    as: 'prodHead', body: { to: 'received' },
  });
  assert.equal(got.status, 200, JSON.stringify(got.body));
  assert.equal(got.body.state, 'received');
});

// The notification Gaurav asked for, in the portal's own bell.
test('the floor is told when sets are sent for printing', async () => {
  const { app } = seed();
  const made = await open(app);
  await upload(app, '/api/files?kind=set_files&of=pl-3', {
    as: 'planner',
    bytes: Buffer.alloc(1024, 7),
    filename: 'sets.zip',
    contentType: 'application/zip',
  });
  await call(app, 'POST', `/api/set-generations/${made.body.ref}/state`, {
    as: 'planner', body: { to: 'sent_for_printing' },
  });

  const bell = await call(app, 'GET', '/api/notices', { as: 'prodHead' });
  assert.ok(
    (bell.body.rows ?? []).some((n) => n.say === 'notice.setsSentForPrinting'),
    'the production head was not told',
  );
});

// The "another user cannot see this" check.
test('a partner cannot see or touch a set generation', async () => {
  const { app } = seed();
  const made = await open(app);
  const theirs = await call(app, 'GET', '/api/set-generations', { as: 'partnerA' });
  assert.ok(
    theirs.status === 403 || (theirs.body.rows ?? []).length === 0,
    'a partner could read the floor handover',
  );
  const moved = await call(app, 'POST', `/api/set-generations/${made.body.ref}/state`, {
    as: 'partnerB', body: { to: 'received' },
  });
  assert.ok(moved.status === 403 || moved.status === 404, `got ${moved.status}`);
});
