// The home screen.
//
// Three things are worth holding down here, and they are the three that
// would quietly go wrong: that a figure is counted rather than kept, that a
// block a role may not read is absent rather than zero, and that scope still
// narrows a count the way it narrows the records behind it.

import test from 'node:test';
import assert from 'node:assert/strict';

import { MOUNTED } from '../src/routes/index.js';
import { portal, call, SEED } from './harness.js';

/** Papers actually signed, which is what the go-live guard counts now. A
 *  partner with none of these cannot be made live however complete the rest
 *  of the record looks. */
const signedPapers = (papers, who = 'u-05') => papers.map((paper) => ({
  paper,
  document_id: `doc-${paper}`,
  state: 'signed',
  sent_at: new Date('2026-11-20'),
  sent_by: who,
  signed_at: new Date('2026-11-22'),
  signed_by_name: 'Sample Signatory',
  file_id: `f-${paper}`,
  sandbox: true,
}));


// The shared seed carries cases but no partner accounts, and two of these
// tests are about counting partners.
const seed = () => portal({
  seed: {
    ...SEED,
    partners: [
      {
        _id: 'p-coastal', ref: 'CP-0001', name: 'Coastal Dental Supplies',
        engagements: [{ kind: 'distributor' }], territory: 'south', city: 'Chennai',
        state: 'in_onboarding', reviewed_by: 'u-05', reviewed_at: new Date('2026-11-28'),
        gstin: '33AAAAA0000A1Z5', esigns: signedPapers(['agreement', 'nda']),
        credit_limit_paise: 0,
        created_at: new Date('2026-11-10'), created_by: 'u-06', owner_id: 'u-06',
      },
      {
        _id: 'p-northline', ref: 'CP-0002', name: 'Northline Dental',
        engagements: [{ kind: 'distributor' }], territory: 'west', city: 'Pune',
        state: 'live', reviewed_by: 'u-05', reviewed_at: new Date('2026-11-20'),
        gstin: '27BBBBB0000B1Z5', agreement: 'ag-2', nda: 'nda-2',
        credit_limit_paise: 0,
        created_at: new Date('2026-11-05'), created_by: 'u-06', owner_id: 'u-06',
      },
    ],
  },
});
const tile = (body, key) => [...body.period, ...body.now].find((t) => t.key === key);
const chart = (body, key) => body.charts.find((c) => c.key === key);
const waiting = (body, key) => body.waiting.find((w) => w.key === key);

test('every figure is counted, never kept', async () => {
  const { app } = seed();

  const before = await call(app, 'GET', '/api/home', { as: 'super' });
  const was = tile(before.body, 'partnersLive').value;

  // Nothing updates a total anywhere, because there is no total to update:
  // the next read counts the rows again. This is the one screen most tempted
  // to keep a second copy of a number, which is why it has a test saying it
  // does not.
  await call(app, 'POST', '/api/partners/CP-0001/state', {
    as: 'programHead', body: { to: 'proposed' },
  });
  await call(app, 'POST', '/api/partners/CP-0001/state', { as: 'admin', body: { to: 'live' } });

  const after = await call(app, 'GET', '/api/home', { as: 'super' });
  assert.equal(tile(after.body, 'partnersLive').value, was + 1);
});

test('what is waiting on you comes before any count', async () => {
  const { app } = seed();
  const { status, body } = await call(app, 'GET', '/api/home', { as: 'admin' });
  assert.equal(status, 200);

  // The decision of 03-12-2026, as a shape rather than a layout note: the
  // response puts the queue first, so no screen can quietly reorder it.
  assert.ok(Array.isArray(body.waiting));
  assert.deepEqual(Object.keys(body),
    ['role', 'on', 'range', 'applied', 'filters', 'waiting', 'period', 'now', 'charts', 'blocks']);

  await call(app, 'POST', '/api/partners/CP-0001/state', {
    as: 'programHead', body: { to: 'proposed' },
  });
  const after = await call(app, 'GET', '/api/home', { as: 'admin' });
  // The key is the turn's own — what Admin has to *do*, not the state the
  // record is in. Rebuilt 06-12-2026 off `waitingFor`.
  const w = waiting(after.body, 'turn.makePartnerLive');
  assert.equal(w.count, 1);
  // And it says which screen deals with it, by the spine's own key, so the
  // home screen needs no second map of what lives where.
  assert.equal(w.module, 'M08');
});

test('only the person who can act is told to act', async () => {
  // The defect this replaced. "Waiting on you" was pushed to from inside
  // each area's block, so it was derived from what a role may *read*: six
  // roles were told to approve a dentist and seven to make a partner live,
  // when Admin alone may do either. Being told to press a button that is
  // not on your screen is worse than being told nothing.
  const { app } = seed();
  await call(app, 'POST', '/api/partners/CP-0001/state', {
    as: 'programHead', body: { to: 'proposed' },
  });

  const admin = await call(app, 'GET', '/api/home', { as: 'admin' });
  assert.equal(waiting(admin.body, 'turn.makePartnerLive')?.count, 1, 'Admin may, so Admin is told');

  for (const who of ['accounts', 'management', 'quality', 'programHead']) {
    const them = await call(app, 'GET', '/api/home', { as: who });
    if (them.status !== 200) continue;
    assert.equal(
      waiting(them.body, 'turn.makePartnerLive'), undefined,
      `${who} cannot make a partner live and must not be told to`,
    );
  }
});

test('a block a role may not read is absent, not zero', async () => {
  const { app } = seed();

  const admin = await call(app, 'GET', '/api/home', { as: 'admin' });
  assert.ok(tile(admin.body, 'logins'), 'Admin reads access');

  // The program head holds nothing in access. A zero would still be a
  // number — it would tell her how many logins exist, through a screen that
  // refuses her the records. Absent is the only honest answer.
  const hers = await call(app, 'GET', '/api/home', { as: 'programHead' });
  assert.equal(tile(hers.body, 'logins'), undefined);
  assert.equal(tile(hers.body, 'signedIn'), undefined);
  assert.equal(tile(hers.body, 'failedSignIns'), undefined);
  assert.ok(!hers.body.blocks.some((b) => b.key === 'recentAccess'));
  // And no chart drawn from records she cannot read.
  assert.equal(chart(hers.body, 'loginsByRole'), undefined);

  // What she does hold still arrives.
  assert.ok(tile(hers.body, 'partnersLive'));
});

test('scope narrows a count the way it narrows the records', async () => {
  const { app } = seed();

  // The seed's cases carry fixed dates, so the range is fixed too. On the
  // default thirty days this passed until 20-12-2026 and then counted none.
  const home = '/api/home?range=custom&from=2026-11-01&to=2026-11-30';
  const all = await call(app, 'GET', home, { as: 'super' });
  const theirs = await call(app, 'GET', home, { as: 'partnerA' });

  // A partner's home counts a partner's own book. The numbers come from the
  // same query the records come from, so there is no second rule here to
  // get out of step with scope.js.
  const mine = tile(theirs.body, 'casesRaised').value;
  const every = tile(all.body, 'casesRaised').value;
  assert.ok(mine > 0, 'the partner has cases');
  assert.ok(mine < every, `partner ${mine} should be fewer than all ${every}`);

  const rows = await call(app, 'GET', '/api/cases', { as: 'partnerA' });
  assert.ok(rows.body.rows.length >= mine);
});

test('signing out of the portal does not leave a home behind', async () => {
  const { app } = seed();
  const { status } = await call(app, 'GET', '/api/home', {});
  assert.equal(status, 401);
});

test('the routes are mounted from one list', async () => {
  const { app } = seed();

  // This list used to be written out three times — server, dev portal and
  // this harness — and drifted the first time anybody added a route. The
  // harness being one of the three was the dangerous part: a route left out
  // of it had no tests, and nothing failed to say so.
  //
  // Now there is one list. This reads what the harness actually mounted and
  // holds it against that list, so a route added to one and not the other
  // fails here rather than in six months.
  const mounted = (app._router?.stack ?? app.router?.stack ?? [])
    .filter((l) => l.regexp && l.name === 'router')
    .map((l) => l.regexp.source);

  for (const path of MOUNTED) {
    const found = mounted.some((src) => src.includes(path.replace(/\//g, '\\/')));
    assert.ok(found, `${path} is in the list but not mounted`);
  }
  assert.equal(mounted.length, MOUNTED.length,
    `${mounted.length} routers mounted, ${MOUNTED.length} in the list`);
});


test('a date range only applies to things that happened', async () => {
  const { app } = seed();

  const wide = await call(app, 'GET', '/api/home?range=365d', { as: 'super' });
  const narrow = await call(app, 'GET', '/api/home?range=today', { as: 'super' });

  // Cases were raised on a date, so a shorter window finds fewer of them.
  assert.ok(tile(narrow.body, 'casesRaised').value <= tile(wide.body, 'casesRaised').value);

  // A partner being live is true today and has no date to be counted over.
  // If the range moved this, the filter would be quietly misreporting it —
  // which is the whole reason the two travel apart.
  assert.equal(
    tile(narrow.body, 'partnersLive').value,
    tile(wide.body, 'partnersLive').value,
  );
  assert.ok(wide.body.period.some((x) => x.key === 'casesRaised'));
  assert.ok(wide.body.now.some((x) => x.key === 'partnersLive'));
});

test('a range that cannot be read falls back and says so', async () => {
  const { app } = seed();

  const nonsense = await call(app, 'GET', '/api/home?range=last_tuesday', { as: 'super' });
  assert.equal(nonsense.status, 200);
  assert.equal(nonsense.body.range.key, '30d');
  assert.equal(nonsense.body.range.fellBack, true);

  const backwards = await call(app, 'GET', '/api/home?range=custom&from=2026-12-01&to=2026-01-01', { as: 'super' });
  assert.equal(backwards.body.range.fellBack, true);

  // Choosing "custom" before typing any dates is not a mistake, so it is not
  // reported as one — a red line that appears the moment you open the picker
  // trains people to ignore red lines.
  const notYet = await call(app, 'GET', '/api/home?range=custom', { as: 'super' });
  assert.equal(notYet.body.range.fellBack, false);
  assert.equal(notYet.body.range.asked, 'custom');
});

test('a filter narrows the figures and says which one it applied', async () => {
  const { app } = seed();

  const all = await call(app, 'GET', '/api/home?range=365d', { as: 'super' });
  const west = await call(app, 'GET', '/api/home?range=365d&territory=west', { as: 'super' });

  assert.equal(west.body.applied.territory, 'west');
  assert.ok(
    tile(west.body, 'partnersLive').value <= tile(all.body, 'partnersLive').value,
    'a territory cannot hold more accounts than every territory',
  );

  // A filter that would narrow nothing this person can see is not offered:
  // a select with one option is a control that does nothing.
  for (const f of all.body.filters) assert.ok(f.values.length > 1, `${f.key} has one value`);
});

test('a folded tail sits last, not wherever its size would put it', async () => {
  const { app } = seed();
  const { body } = await call(app, 'GET', '/api/home', { as: 'super' });

  for (const c of body.charts.filter((x) => x.kind === 'bar')) {
    const at = c.rows.findIndex((r) => r.label === 'rest');
    if (at === -1) continue;
    assert.equal(at, c.rows.length - 1, `${c.key} folds its tail into the middle`);
  }
});

test('a line over time keeps its quiet days', async () => {
  const { app } = seed();
  const { body } = await call(app, 'GET', '/api/home?range=30d', { as: 'super' });
  const line = chart(body, 'casesOverTime');

  // Thirty days means thirty points, zeros included. A line that skips its
  // quiet days lies about the shape of the work.
  assert.equal(line.bucket, 'day');
  assert.equal(line.rows.length, 30);

  const long = await call(app, 'GET', '/api/home?range=365d', { as: 'super' });
  assert.equal(chart(long.body, 'casesOverTime').bucket, 'week');
});

// A turn held by a person, not a role.
//
// This test is in the API tests and not in core's on purpose: the bug it
// guards was a disagreement between the two. `heldBy` matched a relationship
// against `me._id`, and the session has never put `_id` on the request —
// `userFromClaims` builds `{ id, role, partner_id, dentist_id, … }`. So every
// turn held by a *person* resolved to nobody: a lead's owner was never told
// to follow it up, a non-conformance's owner was never told to contain it.
// The dentist and the partner were fine, which is why nobody noticed — those
// match on `dentist_id` and `partner_id`.
//
// Core's own tests passed throughout, because every one of them built a `me`
// with `_id`: a shape the application does not make. So the check has to be
// made here, through a real request, with a real session on it.
test('a lead reaches the person holding it, through a real session', async () => {
  const { app, store } = portal();

  store._data.leads.push({
    _id: 'l-own', name: 'Sample Dental Depot', city: 'Nashik', state: 'contacted',
    desk: 'bizdev', owner_id: 'u-04', sourced_by: 'u-04', sourced_desk: 'bizdev',
    source: 'meta_paid', contact_consent: true, consent_method: 'web_form',
    call_outcomes: [{ outcome: 'interested', at: new Date('2026-12-01') }],
    next_follow_up: new Date('2026-12-02'),
    created_at: new Date('2026-11-30'), created_by: 'u-04',
    state_changed_at: new Date('2026-12-01'),
  });

  const mine = await call(app, 'GET', '/api/home', { as: 'bizdev' });
  assert.equal(mine.status, 200);
  const keys = (mine.body.waiting ?? []).map((w) => w.key);
  assert.ok(keys.includes('turn.followUp'),
    'the person who owns this lead is not told to follow it up');

  // And it is theirs alone: the other desk's member is not holding it.
  const others = await call(app, 'GET', '/api/home', { as: 'salesMember' });
  assert.ok(!((others.body.waiting ?? []).map((w) => w.key).includes('turn.followUp')),
    'somebody else was told to follow up a lead that is not theirs');
});
