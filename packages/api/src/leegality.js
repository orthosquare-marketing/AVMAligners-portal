// Getting a paper signed, through Leegality.
//
// The same seam as files.js, store.js and razorpay.js: a few methods, two
// implementations, one talking to Leegality and one answering from memory so
// the whole path — sent, signed, webhook, forged webhook, replay — is
// exercised by the suite without a network, an account or a key.
//
// What the portal uses it for is the two papers an account cannot go live
// without: the channel partner agreement and the NDA. Those were strings on
// the partner record, and `documents_complete` passed the moment somebody
// typed something into them. Afterwards they are a signed PDF in the file
// store with an audit trail behind it, and the guard passes on evidence.
//
// Four things here come from Leegality's own documentation and are not
// choices of ours:
//
// **Two different auth schemes.** Creating a request is v3.0 with an
// `X-Auth-Token` header. Fetching the signed file is v3.3, same header. The
// v4 download endpoint uses a bearer token instead, which is a different
// credential to obtain and keep — so this uses v3.3 and stays on one key.
//
// **The signed file is never handed to us directly.** fetchDocument returns
// a CDN link that expires in fifteen seconds, so it has to be followed at
// once, server-side. A link stored and followed later is a 404.
//
// **A webhook is verified by a field in the body, not a header.** `mac` is a
// hex HMAC-SHA1 of the document id, keyed with the account's Private Salt.
// No salt configured means no mac, so a deployment that has not set one
// cannot tell Leegality from anybody else — which is why this refuses to
// run without it rather than accepting unsigned callbacks.
//
// **The Basic plan has one workflow.** `profileId` is that workflow, so the
// agreement and the NDA both go through it. Nothing here may assume a
// workflow per document type.

import { createHmac, timingSafeEqual } from 'node:crypto';

// Leegality takes the file base64-encoded inside a JSON body, so unlike
// everything else in this portal a document does sit in memory whole. Their
// own limit is 15 MB before encoding; ours is lower, because base64 adds a
// third again and two people sending at once on a 512 MB instance is the
// instance. A bigger paper is refused with a reason rather than attempted.
export const MOST_WE_SEND = 8 * 1024 * 1024;

/** Is this `mac` really Leegality's, for this document id? */
export function macFits(documentId, mac, salt) {
  if (!documentId || !mac || !salt) return false;
  const mine = createHmac('sha1', salt).update(String(documentId)).digest();
  let theirs;
  try { theirs = Buffer.from(String(mac), 'hex'); } catch { return false; }
  if (theirs.length !== mine.length) return false;
  return timingSafeEqual(mine, theirs);
}

/**
 * Leegality itself.
 *
 * @param {{token: string, salt: string, profileId: string,
 *          sandbox?: boolean, origin?: string}} opts
 */
export function leegalityGateway({
  token, salt, profileId,
  sandbox = String(process.env.LEEGALITY_SANDBOX ?? 'yes') !== 'no',
  origin,
} = {}) {
  const host = origin ?? (sandbox
    ? 'https://sandbox.leegality.com'
    : 'https://app1.leegality.com');

  const ready = Boolean(token && salt && profileId);

  async function ask(method, path, body) {
    const res = await fetch(`${host}${path}`, {
      method,
      headers: { 'x-auth-token': token, 'content-type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
    });
    const out = await res.json().catch(() => ({}));
    // Their own status, which is not the HTTP one: 1 is success, 0 is a
    // validation or configuration error, and both arrive as HTTP 200.
    if (!res.ok || out.status !== 1) {
      const said = out?.messages?.[0]?.message ?? `HTTP ${res.status}`;
      const err = new Error(`Leegality refused: ${said}`);
      err.status = res.status;
      throw err;
    }
    return out.data ?? {};
  }

  return {
    sandbox,
    configured: () => ready,

    /**
     * Send a paper out for signature.
     *
     * `irn` is our own reference travelling with the document, so a webhook
     * can be tied back to the partner and the paper without trusting
     * anything a signer could edit.
     */
    async send({ name, pdfBase64, invitees, irn }) {
      const data = await ask('POST', '/api/v3.0/sign/request', {
        profileId,
        irn,
        file: { name, file: pdfBase64 },
        invitees: invitees.map((i) => ({
          name: i.name,
          ...(i.email ? { email: i.email } : {}),
          ...(i.phone ? { phone: i.phone } : {}),
        })),
      });
      return {
        documentId: data.documentId,
        invitees: (data.invitees ?? []).map((i) => ({
          name: i.name, email: i.email ?? null, phone: i.phone ?? null,
          signUrl: i.signUrl, expiresAt: i.expiryDate ?? null,
        })),
      };
    },

    /**
     * The signed PDF, as bytes.
     *
     * Two hops, because Leegality hands back a link rather than the file,
     * and that link is good for fifteen seconds. Followed here and now, in
     * the same call, for that reason and no other.
     */
    async signedPdf(documentId) {
      const data = await ask(
        'GET',
        `/api/v3.3/document/fetchDocument?documentId=${encodeURIComponent(documentId)}`
        + '&documentDownloadType=DOCUMENT',
      );
      if (!data.file) return null;
      const res = await fetch(data.file);
      if (!res.ok) throw new Error(`The signed document could not be fetched (HTTP ${res.status}).`);
      return Buffer.from(await res.arrayBuffer());
    },

    signed: (documentId, mac) => macFits(documentId, mac, salt),
  };
}

/** The same methods, with no network and no account. */
export function memoryLeegality({ salt = 'test-salt' } = {}) {
  const sent = new Map();
  let n = 0;

  return {
    sandbox: true,
    configured: () => true,

    async send({ name, pdfBase64, invitees, irn }) {
      n += 1;
      const documentId = `doc_test_${n}`;
      sent.set(documentId, { documentId, name, irn, pdfBase64, signed: false });
      return {
        documentId,
        invitees: invitees.map((i, k) => ({
          name: i.name, email: i.email ?? null, phone: i.phone ?? null,
          signUrl: `https://sandbox.leegality.com/sign/test${n}-${k}`,
          expiresAt: null,
        })),
      };
    },

    async signedPdf(documentId) {
      const d = sent.get(documentId);
      if (!d) { const e = new Error('Leegality refused: no.document.found'); e.status = 400; throw e; }
      if (!d.signed) { const e = new Error('Leegality refused: no.document.found'); e.status = 400; throw e; }
      return Buffer.from(`%PDF-1.4 signed ${documentId}\n`);
    },

    signed: (documentId, mac) => macFits(documentId, mac, salt),

    // --- for the tests only -------------------------------------------------
    /** Pretend the invitee signed, and hand back the body Leegality posts. */
    _signedBy({ documentId, inviteeName = 'Sample Signer' }) {
      const d = sent.get(documentId);
      if (d) d.signed = true;
      const body = JSON.stringify({
        webhookType: 'SUCCESS',
        eventType: 'SIGNED',
        document: { documentId, documentStatus: 'SIGNED', irn: d?.irn ?? null },
        invitee: { inviteeName, invitationStatus: 'SIGNED' },
        mac: createHmac('sha1', salt).update(String(documentId)).digest('hex'),
      });
      return { body, documentId };
    },
    _salt: salt,
  };
}

/** The gateway this deployment should use, from the environment. */
export function leegalityFromEnv(env = process.env) {
  if (!env.LEEGALITY_TOKEN || !env.LEEGALITY_SALT || !env.LEEGALITY_PROFILE_ID) return null;
  return leegalityGateway({
    token: env.LEEGALITY_TOKEN,
    salt: env.LEEGALITY_SALT,
    profileId: env.LEEGALITY_PROFILE_ID,
    sandbox: String(env.LEEGALITY_SANDBOX ?? 'yes') !== 'no',
  });
}
