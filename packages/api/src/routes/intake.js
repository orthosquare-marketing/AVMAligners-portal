// Where leads come in from.
//
// 07-12-2026. Until today this portal could not receive a lead from outside
// at all. Every lead had to be typed in by the call centre, which meant a
// Meta lead form, a Google form and the website had nowhere to post, and the
// source recorded on a lead was whatever the person typing it remembered a
// week later. Gaurav: "marketing has to connect the sources to the portal —
// Facebook or Meta, then Google, then websites — then Namrata should get all
// the leads from these sources and she should be able to see from which
// source the lead is coming."
//
// Two halves, deliberately apart:
//
// **The sources screen** is Marketing's. They make one source per connected
// channel and get a key once. The key is never stored — only its SHA-256 and
// its last four characters, which is all a screen needs to tell two keys
// apart. Exactly the temporary-password rule, for the same reason: a secret
// the system can read back is a secret that leaks.
//
// **The intake** carries no session at all. It is the only route in this
// portal that an outsider calls, so it is written to be boring: the key says
// which source this is, the body says who the person is, and nothing in the
// body can change the channel, the desk or the territory the key was issued
// for. A caller who guesses a body field cannot make their lead look like it
// came from somewhere else.
//
// What it deliberately does not do: no lead is created without consent
// recorded, the same rule the typed-in route has, because a form that posts
// leads without consent is exactly where the DPDP Act bites.

import { Router } from 'express';
import { z } from 'zod';
import { randomBytes } from 'node:crypto';

import { LEAD_SOURCES, makeRef, seqKey, move } from '@avm/core';
import { sha256 } from '../auth.js';
import { authorize, authorizeMove, withScope, needsModule, notYours } from '../middleware.js';
import { list } from '../handlers.js';

// The same three lines every route file in this package carries. Kept local
// rather than shared, because the one thing this file is trying to be is
// easy to read end to end without following imports out of it.
const validate = (schema) => (req, res, next) => {
  const r = schema.safeParse(req.body);
  if (!r.success) return next(r.error);
  req.body = r.data;
  next();
};

/** The key itself. Read off a screen and pasted into somebody else's form,
 *  so the confusable characters are left out. */
function intakeKey() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
  const bytes = randomBytes(24);
  return Array.from(bytes, (b) => alphabet[b % alphabet.length]).join('');
}

export function leadSourceRoutes() {
  const r = Router();
  r.use(needsModule('M29'), withScope('lead_sources'));

  r.get('/', authorize('sales', 'read'),
    list({ filterable: ['state', 'source'], sort: { created_at: -1 } }));

  /**
   * Connect a source, and hand back its key once.
   *
   * The key is in this response and nowhere else, ever again. It is not
   * stored, cannot be looked up, and is not written to the audit trail —
   * which records that a source was connected and by whom, and not the
   * secret itself.
   */
  r.post('/', authorize('sales', 'create'),
    validate(z.object({
      name: z.string().min(2).max(120),
      source: z.enum(LEAD_SOURCES),
      desk: z.enum(['bizdev', 'sales']).default('bizdev'),
      territory: z.string().max(60).nullish(),
    })),
    async (req, res, next) => {
      try {
        const key = intakeKey();
        const now = new Date();
        const seq = await req.db.nextSeq(seqKey('lead_source', now));
        const made = await req.db.insert('lead_sources', {
          ref: makeRef('lead_source', seq, { year: now.getFullYear() }),
          name: req.body.name.trim(),
          source: req.body.source,
          desk: req.body.desk,
          territory: req.body.territory?.trim() || null,
          key_sha256: sha256(key),
          key_last4: key.slice(-4),
          last_used_at: null,
          state: 'live',
          state_changed_at: now,
          state_changed_by: req.user.id,
          created_at: now,
          created_by: req.user.id,
        });

        await req.audit('lead_source.create', 'lead_source', made.ref, {
          after: { name: made.name, source: made.source, desk: made.desk, last4: made.key_last4 },
        });

        // Said once. The screen shows it with a copy button and a warning,
        // because the next render of this page cannot show it again.
        res.status(201).json({ ...req.redact(made), key });
      } catch (e) { next(e); }
    });

  r.post('/:ref/state', authorizeMove('sales'),
    validate(z.object({ to: z.string().min(2), reason: z.string().max(500).nullish() })),
    async (req, res, next) => {
      try {
        const found = await req.db.findOne('lead_sources', req.scoped({ ref: req.params.ref }));
        if (!found) return notYours(res);

        const out = move('lead_source', found, req.body.to, req.user, { reason: req.body.reason });
        if (!out.ok) {
          const status = out.code === 'NOT_YOURS_TO_MOVE' ? 403 : 409;
          return res.status(status).json({ error: out.reason, code: out.code });
        }

        const updated = await req.db.update('lead_sources', { _id: found._id }, {
          ...out.patch, updated_at: new Date(), updated_by: req.user.id,
        });
        await req.audit(out.audit.action, 'lead_source', found.ref, {
          before: out.audit.before, after: out.audit.after, reason: req.body.reason,
        });
        res.json(req.redact(updated));
      } catch (e) { next(e); }
    });

  return r;
}

/** What an outside form may send. Everything else about the lead — the
 *  channel, the desk, the territory — comes from the key. */
const posted = z.object({
  name: z.string().min(2).max(160),
  phone: z.string().min(8).max(20).nullish(),
  email: z.string().email().nullish(),
  city: z.string().max(80).nullish(),
  pin_code: z.string().max(10).nullish(),
  firm_name: z.string().max(160).nullish(),
  note: z.string().max(1000).nullish(),
  contact_consent: z.literal(true),
  consent_method: z.string().min(2).max(60),
  campaign_tag: z.string().max(120).nullish(),
  utm: z.object({
    source: z.string().max(120).nullish(),
    medium: z.string().max(120).nullish(),
    campaign: z.string().max(200).nullish(),
    term: z.string().max(200).nullish(),
    content: z.string().max(200).nullish(),
  }).partial().nullish(),
  gclid: z.string().max(200).nullish(),
  fbclid: z.string().max(200).nullish(),
});

/**
 * The intake itself. No session, no menu, no scope — one key, one lead.
 *
 * Mounted outside the authenticated routes on purpose: this is the only
 * address in the portal that something other than a person calls, and the
 * less it shares with the rest the less there is to get wrong.
 */
export function intakeRoutes() {
  const r = Router();

  // The key is checked before the body, and that order is the point. With
  // `validate(posted)` mounted as middleware ahead of this handler — which is
  // how it was first written — anybody could post an empty object with no key
  // at all and be handed the whole field list back, complete with which ones
  // are required. The care taken three lines below, to answer the same way
  // for a missing key, a wrong one and a revoked one, was undone by the line
  // above it.
  r.post('/leads', async (req, res, next) => {
    try {
      const given = req.get('x-intake-key') ?? '';
      // Deliberately one message for a missing key, a wrong key and a
      // revoked one. A caller probing the difference learns nothing.
      const source = given
        ? await req.db.findOne('lead_sources', { key_sha256: sha256(given), state: 'live' })
        : null;
      if (!source) return res.status(401).json({ error: 'Refused.' });

      // Now that the caller has been let in, the form's own mistakes are
      // worth explaining: whoever is holding a live key is the person
      // building the form.
      const checked = posted.safeParse(req.body);
      if (!checked.success) return next(checked.error);
      req.body = checked.data;

      const now = new Date();
      // A lead carries no reference of its own — it is known by the person
      // and the desk working it, and only becomes a referenced record when
      // it turns into a partner account. So nothing is allocated here.
      const lead = await req.db.insert('leads', {
        name: req.body.name.trim(),
        phone: req.body.phone?.trim() || null,
        email: req.body.email?.trim() || null,
        city: req.body.city?.trim() || null,
        pin_code: req.body.pin_code?.trim() || null,
        firm_name: req.body.firm_name?.trim() || null,
        intake_note: req.body.note?.trim() || null,
        // From the key, never from the body: a form that could name its own
        // channel is a form that can make a cold list look like Meta.
        source: source.source,
        territory: source.territory,
        desk: source.desk,
        from_source_ref: source.ref,
        campaign_tag: req.body.campaign_tag?.trim() || null,
        utm: req.body.utm ?? {},
        gclid: req.body.gclid ?? null,
        fbclid: req.body.fbclid ?? null,
        contact_consent: true,
        consent_method: req.body.consent_method,
        // Taken here, not accepted: a consent time somebody else can set is
        // not a consent time.
        consent_at: now,
        // Nobody owns it yet. It lands on the desk the key names and the
        // first person to pick it up takes it.
        owner_id: null,
        sourced_by: null,
        sourced_desk: source.desk,
        state: 'new',
        state_changed_at: now,
        state_changed_by: source.ref,
        created_at: now,
        created_by: source.ref,
      });

      await req.db.update('lead_sources', { _id: source._id }, { last_used_at: now });

      // The trail names the source, not the key.
      // `actor` is the helper's own answer for the one caller with no
      // person behind it — the same door a payment gateway's webhook uses.
      await req.audit('lead.intake', 'lead', lead._id, {
        actor: { id: source.ref, role: 'intake' },
        after: { source: source.source, from: source.ref },
      });

      // The outside gets a yes and nothing else — no reference, no id. A
      // form that could read back the lead it just made is a form that can
      // read other people's leads by guessing at what it was given.
      res.status(201).json({ ok: true });
    } catch (e) { next(e); }
  });

  return r;
}
