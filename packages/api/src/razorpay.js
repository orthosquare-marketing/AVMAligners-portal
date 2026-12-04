// Taking money through Razorpay.
//
// The same shape as files.js and store.js: a handful of methods, two
// implementations, nothing clever. One talks to Razorpay. The other answers
// from memory so the tests can exercise the whole path — including a
// webhook, including a replayed webhook — without a network, an account or a
// key. A third implementation for another gateway would be four methods and
// not a rewrite of the routes that take money.
//
// Three things here are not style, and are the reason this file exists
// rather than a fetch() in a route:
//
// **The amount never comes from the payer.** The link is created for what
// the invoice says is owed, and the webhook's amount is checked against that
// same invoice before a receipt is written. A payer who edits the amount in
// the page gets a payment that does not match, and an unmatched payment is a
// thing a human looks at — not a paid invoice.
//
// **A webhook is only believed if it is signed.** Anybody on the internet
// can post to the webhook address. What makes it Razorpay is an HMAC of the
// exact bytes received, keyed with a secret only Razorpay and this portal
// hold. Compared in constant time, because comparing with === leaks how much
// of a forged signature was right.
//
// **Nothing about a card is ever ours.** The payer types their card on
// Razorpay's page, not on ours. What comes back and what we keep is a
// payment id, a method name and an amount. There is no field here that could
// hold a card number, which is the only reliable way not to store one.
//
// Live keys need saying out loud. RAZORPAY_MODE must be 'live' before a key
// beginning rzp_live_ is accepted, so a test deployment handed a live key
// refuses to start the gateway rather than quietly charging real cards.

import { createHmac, timingSafeEqual } from 'node:crypto';

const BASIC = (id, secret) => `Basic ${Buffer.from(`${id}:${secret}`).toString('base64')}`;

/**
 * Is this signature really Razorpay's, over exactly these bytes?
 *
 * `raw` must be the body as received. A body that has been parsed and
 * re-serialised is a different sequence of bytes — different key order,
 * different spacing — and will not verify, which is the commonest way this
 * check gets quietly disabled by somebody who assumes it is broken.
 */
export function signatureFits(raw, signature, secret) {
  if (!raw || !signature || !secret) return false;
  const mine = createHmac('sha256', secret).update(raw).digest();
  let theirs;
  try { theirs = Buffer.from(String(signature), 'hex'); } catch { return false; }
  if (theirs.length !== mine.length) return false;
  return timingSafeEqual(mine, theirs);
}

/**
 * Razorpay itself.
 *
 * @param {{keyId: string, keySecret: string, webhookSecret: string,
 *          mode?: string, origin?: string}} opts
 */
export function razorpayGateway({
  keyId, keySecret, webhookSecret,
  mode = process.env.RAZORPAY_MODE ?? 'test',
  origin = 'https://api.razorpay.com',
} = {}) {
  const live = String(keyId ?? '').startsWith('rzp_live_');
  if (live && mode !== 'live') {
    throw new Error(
      'RAZORPAY_KEY_ID is a live key but RAZORPAY_MODE is not "live". '
      + 'Set the mode deliberately, or use a test key.',
    );
  }

  const ready = Boolean(keyId && keySecret && webhookSecret);

  async function ask(method, path, body) {
    const res = await fetch(`${origin}${path}`, {
      method,
      headers: {
        authorization: BASIC(keyId, keySecret),
        'content-type': 'application/json',
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    let data;
    try { data = JSON.parse(text); } catch { data = {}; }
    if (!res.ok) {
      // Razorpay's own words where it gave any, and never the key or the
      // body, either of which can carry something that should not be in a
      // log.
      const said = data?.error?.description ?? `HTTP ${res.status}`;
      const err = new Error(`Razorpay refused: ${said}`);
      err.status = res.status;
      throw err;
    }
    return data;
  }

  return {
    live,
    configured: () => ready,

    /**
     * A page the partner can pay this invoice on.
     *
     * `reference_id` is our own invoice reference, which Razorpay requires
     * to be unique — so a second link for the same invoice is refused by
     * Razorpay rather than by a check of ours that could be forgotten. The
     * reference travels back on the webhook, which is how a payment finds
     * its invoice without trusting anything the payer could edit.
     */
    async link({ ref, amountPaise, name, email, phone, expiresAt }) {
      const out = await ask('POST', '/v1/payment_links', {
        amount: amountPaise,
        currency: 'INR',
        accept_partial: false,
        reference_id: ref,
        description: `AVMAligners invoice ${ref}`,
        customer: {
          name: name ?? undefined,
          email: email ?? undefined,
          contact: phone ?? undefined,
        },
        notify: { sms: false, email: false },   // we send it ourselves
        reminder_enable: false,
        notes: { invoice: ref },
        expire_by: expiresAt ? Math.floor(new Date(expiresAt).getTime() / 1000) : undefined,
      });
      return { id: out.id, url: out.short_url, amountPaise: out.amount };
    },

    /** What Razorpay says about a payment, asked of Razorpay rather than
     *  taken from whoever posted to us. */
    async payment(id) {
      const out = await ask('GET', `/v1/payments/${encodeURIComponent(id)}`);
      return {
        id: out.id,
        amountPaise: out.amount,
        status: out.status,
        method: out.method,
        captured: Boolean(out.captured),
        invoiceRef: out.notes?.invoice ?? null,
      };
    },

    signed: (raw, signature) => signatureFits(raw, signature, webhookSecret),
  };
}

/**
 * The same four methods, with no network and no account.
 *
 * Used by every test. It signs with the same HMAC the real one verifies, so
 * a test that forges a webhook fails here exactly as it would in production
 * — which is the only reason a fake is worth having.
 */
export function memoryGateway({ webhookSecret = 'test-webhook-secret' } = {}) {
  const links = new Map();
  const payments = new Map();
  let n = 0;

  return {
    live: false,
    configured: () => true,

    async link({ ref, amountPaise }) {
      if ([...links.values()].some((l) => l.ref === ref)) {
        const err = new Error('Razorpay refused: reference_id is already in use');
        err.status = 400;
        throw err;
      }
      n += 1;
      const id = `plink_test_${n}`;
      links.set(id, { id, ref, amountPaise });
      return { id, url: `https://rzp.io/i/test${n}`, amountPaise };
    },

    async payment(id) {
      const p = payments.get(id);
      if (!p) { const e = new Error('Razorpay refused: no such payment'); e.status = 404; throw e; }
      return p;
    },

    signed: (raw, signature) => signatureFits(raw, signature, webhookSecret),

    // --- for the tests only, never called by a route -----------------------
    /** Pretend somebody paid, and hand back the body and signature Razorpay
     *  would have posted. */
    _paid({ invoiceRef, amountPaise, status = 'captured', method = 'upi' }) {
      n += 1;
      const id = `pay_test_${n}`;
      payments.set(id, {
        id, amountPaise, status, method, captured: status === 'captured', invoiceRef,
      });
      const body = JSON.stringify({
        event: 'payment_link.paid',
        payload: {
          payment: { entity: { id, amount: amountPaise, status, method, notes: { invoice: invoiceRef } } },
          payment_link: { entity: { reference_id: invoiceRef } },
        },
      });
      return { body, signature: createHmac('sha256', webhookSecret).update(body).digest('hex') };
    },
    _secret: webhookSecret,
  };
}

/** The gateway this deployment should use, from the environment. */
export function gatewayFromEnv(env = process.env) {
  if (!env.RAZORPAY_KEY_ID || !env.RAZORPAY_KEY_SECRET || !env.RAZORPAY_WEBHOOK_SECRET) return null;
  return razorpayGateway({
    keyId: env.RAZORPAY_KEY_ID,
    keySecret: env.RAZORPAY_KEY_SECRET,
    webhookSecret: env.RAZORPAY_WEBHOOK_SECRET,
    mode: env.RAZORPAY_MODE ?? 'test',
  });
}
