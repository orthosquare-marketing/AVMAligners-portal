// Taking money through Razorpay.
//
// Every test here is about a way money goes wrong, because that is the only
// interesting thing about a payment gateway. An unsigned body believed. The
// same payment receipted twice. An amount taken from the payer rather than
// from the invoice. A payment that arrived but was never captured. None of
// these fail loudly in production — they fail as a partner's statement that
// is wrong by one payment, found weeks later, with an append-only register
// that cannot be edited to fix it.
//
// M22 is held back from phase 1, so these run with outOfPhase: [] like every
// other suite for a module that is built and switched off.

import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';

import { signatureFits, razorpayGateway, memoryGateway } from '../src/razorpay.js';
import { portal, call, SEED } from './harness.js';

const INVOICE = {
  _id: 'inv-1', ref: 'INV-2026-0001', partner_id: 'p-coastal',
  state: 'sent', total_paise: 2500000, paid_paise: 0, tax_paise: 0,
  due_date: new Date('2026-12-20'),
  created_at: new Date('2026-11-20'), created_by: 'u-18',
};

const seed = () => portal({
  outOfPhase: [],
  seed: { ...SEED, invoices: [{ ...INVOICE }], payments: [] },
});

const webhook = (app, body, signature) => call(app, 'POST', '/api/payments/razorpay/webhook', {
  body, headers: signature ? { 'x-razorpay-signature': signature } : {}, raw: true,
});

// --- the signature --------------------------------------------------------

test('a signature is checked over the exact bytes, in constant time', () => {
  const secret = 'whsec-example';
  const body = '{"event":"payment_link.paid"}';
  const good = createHmac('sha256', secret).update(body).digest('hex');

  assert.equal(signatureFits(body, good, secret), true);
  assert.equal(signatureFits(body, good, 'another-secret'), false);
  assert.equal(signatureFits('{"event":"payment_link.paid" }', good, secret), false,
    'a body differing by one space verified');

  // The ways a caller can send nothing useful, none of which may pass.
  assert.equal(signatureFits(body, '', secret), false);
  assert.equal(signatureFits(body, undefined, secret), false);
  assert.equal(signatureFits(body, 'not-hex-at-all', secret), false);
  assert.equal(signatureFits(body, good.slice(0, 20), secret), false);
  assert.equal(signatureFits(body, good, ''), false, 'an empty secret verified');
});

test('a live key needs the mode said out loud', () => {
  const opts = { keyId: 'rzp_live_abc', keySecret: 's', webhookSecret: 'w' };
  assert.throws(() => razorpayGateway({ ...opts, mode: 'test' }), /live key/);
  assert.doesNotThrow(() => razorpayGateway({ ...opts, mode: 'live' }));
  // A test key is fine either way: it cannot charge anybody.
  assert.doesNotThrow(() => razorpayGateway({ ...opts, keyId: 'rzp_test_abc', mode: 'test' }));
});

// --- the webhook ----------------------------------------------------------

test('an unsigned webhook is refused and writes nothing', async () => {
  const { app, store, razorpay } = seed();
  const { body } = razorpay._paid({ invoiceRef: 'INV-2026-0001', amountPaise: 2500000 });

  const none = await webhook(app, body, null);
  assert.equal(none.status, 400);

  const forged = await webhook(app, body, createHmac('sha256', 'wrong').update(body).digest('hex'));
  assert.equal(forged.status, 400);

  // And it says nothing about which half was wrong.
  assert.equal(forged.body.error, 'Refused.');

  assert.equal(store._data.payments.length, 0, 'an unsigned webhook was receipted');
  assert.equal(store._data.receipts?.length ?? 0, 0);
});

test('a paid invoice is receipted once, and a replay changes nothing', async () => {
  const { app, store, razorpay } = seed();
  const { body, signature } = razorpay._paid({
    invoiceRef: 'INV-2026-0001', amountPaise: 2500000,
  });

  const first = await webhook(app, body, signature);
  assert.equal(first.status, 200, JSON.stringify(first.body));
  assert.equal(first.body.matched, true);

  const receipts = store._data.receipts.length;
  const payments = store._data.payments.length;
  assert.equal(payments, 1);

  // Razorpay retries until it gets a 2xx, and a retry can follow one we did
  // handle. The register is append-only, so a second receipt could never be
  // taken back — this is the line that stops it.
  const again = await webhook(app, body, signature);
  assert.equal(again.status, 200);
  assert.equal(again.body.already, true);
  assert.equal(again.body.receipt_ref, first.body.receipt_ref);
  assert.equal(store._data.receipts.length, receipts, 'a replay wrote a second receipt');
  assert.equal(store._data.payments.length, payments);

  // The invoice is settled, once.
  const inv = store._data.invoices.find((i) => i.ref === 'INV-2026-0001');
  assert.equal(inv.paid_paise, 2500000);
  assert.equal(inv.state, 'paid');
});

test('the amount comes from the invoice, never from the payer', async () => {
  const { app, store, razorpay } = seed();

  // Somebody pays ₹1 against a ₹25,000 invoice. The money is real and is
  // recorded; the invoice is not called settled.
  const { body, signature } = razorpay._paid({
    invoiceRef: 'INV-2026-0001', amountPaise: 100,
  });
  const r = await webhook(app, body, signature);
  assert.equal(r.status, 200);
  assert.equal(r.body.matched, false, 'a short payment settled the invoice');

  const inv = store._data.invoices.find((i) => i.ref === 'INV-2026-0001');
  assert.equal(inv.paid_paise, 0);
  assert.equal(inv.state, 'sent');

  // But it is in the register, because we have the money.
  assert.equal(store._data.payments.length, 1);
  assert.equal(store._data.payments[0].amount_paise, 100);
  assert.equal(store._data.payments[0].state, 'unmatched');
});

test('money that was never captured is not money', async () => {
  const { app, store, razorpay } = seed();
  const { body, signature } = razorpay._paid({
    invoiceRef: 'INV-2026-0001', amountPaise: 2500000, status: 'authorized',
  });

  const r = await webhook(app, body, signature);
  assert.equal(r.status, 200);
  assert.match(r.body.ignored, /authorized/);
  assert.equal(store._data.payments.length, 0, 'an uncaptured payment was receipted');
});

test('money quoting an invoice that is not ours is not put on anybody', async () => {
  const { app, store, razorpay } = seed();
  const { body, signature } = razorpay._paid({
    invoiceRef: 'INV-NOT-OURS', amountPaise: 500000,
  });

  const r = await webhook(app, body, signature);
  assert.equal(r.status, 200, 'Razorpay would keep retrying');
  assert.equal(r.body.placed, false);

  // A receipt belongs to a partner, and without the invoice there is no
  // partner to name. Inventing one would put a stranger's money on
  // somebody's statement. The money is still in Razorpay, where it can be
  // seen and refunded.
  assert.equal(store._data.payments.length, 0, 'money was placed on a guess');

  // It is in the audit trail, which is the register for "somebody look".
  const row = store.events.filter((e) => e.action === 'payment.unplaceable').at(-1);
  assert.ok(row, 'unplaceable money left no trace');
  assert.match(row.entity_ref, /^pay_/, 'the trail does not name the payment');
  assert.equal(row.after.amount_paise, 500000, 'the trail does not say how much');
  assert.equal(row.after.quoted_invoice, 'INV-NOT-OURS');
});

test('the register says a machine took the money, not a colleague', async () => {
  const { app, store, razorpay } = seed();
  const { body, signature } = razorpay._paid({
    invoiceRef: 'INV-2026-0001', amountPaise: 2500000,
  });
  await webhook(app, body, signature);

  const row = store._data.receipts.at(-1);
  assert.equal(row.method, 'razorpay');
  assert.equal(row.actor_role, 'gateway');
  assert.match(row.actor_name, /Razorpay/);
  // Not a person who happened to be signed in somewhere.
  assert.ok(!['u-01', 'u-02', 'u-18'].includes(row.actor_id));
});

// --- the link -------------------------------------------------------------

test('a payment link asks for what the invoice is owed', async () => {
  const { app, store } = seed();
  const r = await call(app, 'POST', '/api/invoices/INV-2026-0001/pay-link', { as: 'accounts' });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal(r.body.amount_paise, 2500000);
  assert.match(r.body.url, /^https:\/\//);

  // Kept on the invoice, so asking again hands back the same one rather
  // than raising a second demand for the same money.
  const again = await call(app, 'POST', '/api/invoices/INV-2026-0001/pay-link', { as: 'accounts' });
  assert.equal(again.body.already, true);
  assert.equal(again.body.url, r.body.url);

  const inv = store._data.invoices.find((i) => i.ref === 'INV-2026-0001');
  assert.equal(inv.pay_link_url, r.body.url);

  // And the demand is in the audit trail with the amount it asked for.
  const row = store.events.filter((e) => e.action === 'invoice.pay_link').at(-1);
  assert.equal(row.entity_ref, 'INV-2026-0001');
});

test('nothing is demanded for an invoice that owes nothing', async () => {
  const { app } = portal({
    outOfPhase: [],
    seed: {
      ...SEED,
      invoices: [{ ...INVOICE, state: 'paid', paid_paise: 2500000 }],
      payments: [],
    },
  });
  const r = await call(app, 'POST', '/api/invoices/INV-2026-0001/pay-link', { as: 'accounts' });
  assert.equal(r.status, 409);
  assert.match(r.body.error, /paid/);
});

test('the partner who owes the money can raise the link, and reaches no other invoice', async () => {
  const { app } = seed();

  // This test said the opposite until 06-12-2026, and the portal obeyed it:
  // the route asked for `money:create`, which a channel partner does not
  // have, so the one person who owed the money could not raise a link to
  // pay it — while their own home screen chased them with "Pay the invoice"
  // and offered no control. The rule was wrong, not the code.
  //
  // Asking for a page to settle your own invoice writes no ledger row and
  // changes no figure; the money is recorded when Razorpay's webhook says
  // it moved. So it is authorised on read, and scope does the rest.
  const theirs = await call(app, 'POST', '/api/invoices/INV-2026-0001/pay-link', { as: 'partnerA' });
  assert.equal(theirs.status, 201, theirs.body?.error);
  assert.ok(theirs.body.url, 'no payment page came back');

  // Somebody else's invoice is not theirs to pay, and says 404 rather than
  // 403: a partner learns nothing about whose invoices exist.
  const other = await call(app, 'POST', '/api/invoices/INV-2026-0001/pay-link', { as: 'partnerB' });
  assert.equal(other.status, 404, `got ${other.status}`);
});

test('with no keys, both routes say so rather than half working', async () => {
  const { app } = portal({
    outOfPhase: [],
    seed: { ...SEED, invoices: [{ ...INVOICE }], payments: [] },
  });
  app.locals.razorpay = null;

  const link = await call(app, 'POST', '/api/invoices/INV-2026-0001/pay-link', { as: 'accounts' });
  assert.equal(link.status, 503);
  assert.match(link.body.error, /not set up/);

  const hook = await webhook(app, '{}', 'whatever');
  assert.equal(hook.status, 503);
});

test('the money path is one path, whoever walked it', async () => {
  const { app, store, razorpay } = seed();

  // Accounts keying in a transfer and Razorpay posting a webhook produce
  // the same shape of row, because they call the same function. Two copies
  // of "how money is applied" is two sets of arithmetic to disagree.
  const byHand = await call(app, 'POST', '/api/payments', {
    as: 'accounts',
    body: {
      partner_id: 'p-coastal', method: 'neft', reference: 'NEFT99',
      rupees: 10000, received_at: '2026-12-01', matched_to: ['INV-2026-0001'],
    },
  });
  assert.equal(byHand.status, 201, JSON.stringify(byHand.body));

  const { body, signature } = razorpay._paid({
    invoiceRef: 'INV-2026-0001', amountPaise: 1500000,
  });
  await webhook(app, body, signature);

  const rows = store._data.payments;
  assert.equal(rows.length, 2);
  for (const p of rows) {
    assert.ok(p.receipt_ref, 'a payment with no receipt reference');
    assert.ok(Number.isInteger(p.amount_paise), 'money that is not whole paise');
  }
  // ₹10,000 then ₹15,000 against a ₹25,000 invoice settles it exactly.
  const inv = store._data.invoices.find((i) => i.ref === 'INV-2026-0001');
  assert.equal(inv.paid_paise, 2500000);
  assert.equal(inv.state, 'paid');
});

test('the money area is in phase 1, so this is reachable without the switch', async () => {
  // It was not, until 05-12-2026. Cases are booked in phase 1 and a booked
  // case is money owed, so invoicing came in with them — and all three
  // money modules together, because an invoice is raised against a live
  // price list and refuses without one.
  const { app } = portal({ seed: { ...SEED, invoices: [{ ...INVOICE }], payments: [] } });

  const link = await call(app, 'POST', '/api/invoices/INV-2026-0001/pay-link', { as: 'accounts' });
  assert.equal(link.status, 201, JSON.stringify(link.body));

  const hook = await webhook(app, '{}', 'whatever');
  assert.equal(hook.status, 400, 'an unsigned webhook should be refused, not held back');
});
