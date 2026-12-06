// Channel partner accounts.
//
// Distributor, channel partner and OEM partner are one kind of account under
// three names, and branded or white label is a setting on it rather than a
// different kind. That is the 24-11 decision, and it is why there is one
// route set here instead of three.
//
// The interesting part is the hand-off: a sales member builds the onboarding,
// a sales head reviews it, and only Admin makes it live — and only when the
// documents are actually there. Nobody can shortcut that, because going live
// is a lifecycle move with guards rather than a field anybody can set.

import { Router } from 'express';
import { z } from 'zod';

import {
  creditOf, mayEdit, stageOf, outstanding, FROZEN_FIELDS, move, FILE_KINDS,
  isWhiteLabel, boxLevelOf, ENGAGEMENT_KINDS, BOX_LEVELS, engagementsAreSound,
  setupLine, BRANDING_PRODUCTS, priceListKeyFor, PRODUCT_KEYS, UNPRICED_PAISE,
} from '@avm/core';
import { authorize, authorizeMove, withScope, needsModule, notYours } from '../middleware.js';
import { list, get, create, changeState } from '../handlers.js';
import { MOST_WE_SEND } from '../leegality.js';
import { invoiceForCharges } from '../charges-invoice.js';

/**
 * Who the trail says acted when Leegality did.
 *
 * Not a person. A paper signed at midnight by somebody outside this company
 * did not involve whoever last opened the account.
 */
const GATEWAY_ACTOR = { id: 'leegality', role: 'gateway', name: 'Leegality (webhook)' };

const validate = (schema) => (req, res, next) => {
  const r = schema.safeParse(req.body);
  if (!r.success) return next(r.error);
  req.body = r.data;
  next();
};

/** The terms, which have their own door at /terms. */
const MONEY_FIELDS = ['credit_limit_paise', 'payment_terms_days', 'price_list_id'];

const partnerFields = z.object({
  name: z.string().min(2),
  // How this account trades with us — one way or both. The shape is checked
  // here and the rules in `engagementsAreSound` decide whether the set is
  // one an account may hold: at most one of each kind, an OEM carrying
  // exactly one box way, a distributor carrying none.
  engagements: z.array(z.object({
    kind: z.enum(ENGAGEMENT_KINDS),
    box_level: z.enum(BOX_LEVELS).nullish(),
  })).min(1),
  territory: z.string().min(1),
  city: z.string().optional(),
  gstin: z.string().nullish(),
  // `agreement` and `nda` were free-text boxes here, and the go-live guard
  // read them — so typing the word "yes" into each took an account live with
  // nothing signed. The papers are PDFs uploaded against the account and sent
  // through /esign; what counts is the signed row that comes back.
  brand_profile: z.string().nullish(),
  supply_type_default: z.enum(['full', 'phased']).default('full'),
  // The lead this account came out of, where it came out of one. Naming it
  // is what carries the credit across; an account onboarded cold simply
  // leaves it out.
  from_lead: z.string().nullish(),
});

/**
 * The type and the box level are one fact, so they are refused together.
 *
 * Before 06-12-2026 white label was a boolean beside the type and nothing
 * held the two in step, so an account could be a distributor and white label
 * at once — and the rule deciding whether a dentist may be sent a message
 * from our own WhatsApp sender was reading one of the two.
 */
// One rule, asked in one place. `engagementsAreSound` is what the sample
// data, the migration and this route all check against, so an account that
// the seed can write is an account the route would have accepted.
const soundEngagements = (p) => !p.engagements || engagementsAreSound(p.engagements).ok;
// The rule's own words, not a catch-all. "Check how this account trades"
// tells somebody nothing; "a distributor takes our box with our brand on it,
// so it has no box way" tells them what to change.
const ENGAGEMENTS_UNSOUND = (p) => ({
  message: engagementsAreSound(p.engagements).reason ?? 'Check how this account trades.',
  path: ['engagements'],
});

const newPartner = partnerFields.refine(soundEngagements, ENGAGEMENTS_UNSOUND);

// What may be changed, and by whom, is decided in rules/onboarding.js. What
// may never be changed here is the state: that is the /state route alone.
//
// `engagements` is editable here, because an account that distributed for us
// and then took on white label as well has to be recordable as both. It is a
// Sales Program Head's field, with a reason, like the others that change what
// an account is rather than correcting its details.
//
// `.partial()` cannot be called on a refined schema, so the edit shape is
// built from the same fields and carries the same refinement. An edit may
// leave `engagements` out altogether and change only a detail — but where it
// does send the list, the list it sends must be a whole sound one, because a
// set of ways is replaced and never patched: half a replacement is an account
// nobody can box.
const editPartner = partnerFields.partial().extend({
  reason: z.string().min(5).optional(),
}).refine(soundEngagements, ENGAGEMENTS_UNSOUND);

/**
 * A signed paper, collected and filed.
 *
 * Reached two ways — a webhook from Leegality, and a person pressing "check
 * now" when no webhook arrived — so it is written once. The second exists
 * because a webhook that never comes leaves an account stuck in onboarding
 * with no way forward from inside the portal, and "ring the vendor" is not
 * a way forward.
 *
 * Idempotent on purpose. A webhook can arrive twice, and a person can press
 * check after one already did. The second pass finds the row already signed
 * and changes nothing, rather than filing the same PDF again.
 */
async function collectSigned(req, { documentId, signerName }) {
  const gateway = req.app.locals.leegality;
  const partner = await req.db.findOne('partners', { 'esigns.document_id': documentId });
  if (!partner) return { missing: true };

  const row = (partner.esigns ?? []).find((e) => e.document_id === documentId);
  if (!row) return { missing: true };
  if (row.state === 'signed') return { already: true, partner, row };

  const pdf = await gateway.signedPdf(documentId);
  if (!pdf) return { notReady: true, partner, row };

  // The signed copy goes into the same file store as every other partner
  // paper, so there is one place a paper lives and one set of rules about
  // how long it is kept.
  const fileId = `esign-${documentId}`;
  const { Readable } = await import('node:stream');
  const written = await req.files.put(fileId, Readable.from(pdf), {
    filename: `${partner.ref}-${row.paper}-signed.pdf`,
    contentType: 'application/pdf',
    metadata: { kind: 'partner_doc', partner_id: String(partner._id) },
  });

  const now = new Date();
  await req.db.insert('files', {
    _id: fileId,
    kind: 'partner_doc',
    filename: `${partner.ref}-${row.paper}-signed.pdf`,
    content_type: 'application/pdf',
    size_bytes: written.size,
    sha256: written.sha256,
    note: `Signed through Leegality (${documentId})`,
    partner_id: String(partner._id),
    case_id: null,
    dentist_id: null,
    state: 'uploaded',
    state_changed_at: now,
    state_changed_by: 'leegality',
    created_at: now,
    created_by: 'leegality',
    updated_at: now,
    updated_by: 'leegality',
  });

  const esigns = (partner.esigns ?? []).map((e) => (e.document_id === documentId
    ? { ...e, state: 'signed', signed_at: now, signed_by_name: signerName ?? null, file_id: fileId }
    : e));

  // The row is the paper. There used to be a field beside it holding the
  // same file id, written here so that `documents_complete` could read it —
  // one fact in two places, and the guard checking the copy. The guard
  // counts the signed rows now, so the copy is gone.
  await req.db.update('partners', { _id: partner._id }, {
    esigns,
    updated_at: now,
    updated_by: 'leegality',
  });

  return { partner, row, fileId, signed: true };
}

export function partnerRoutes() {
  const r = Router();

  /**
   * Leegality telling us a paper was signed.
   *
   * No session: the caller is Leegality. What stands in for one is `mac` in
   * the body — a hex HMAC-SHA1 of the document id, keyed with this
   * account's Private Salt. It is a field and not a header, which is their
   * design, not ours; what matters is that an unsigned callback is refused
   * before anything in the body is believed.
   *
   * Mounted before withScope deliberately: there is no user to build a
   * scope from. It reads nothing it was given except the document id, and
   * the signed file comes from asking Leegality for it.
   */
  r.post('/esign/webhook', needsModule('M05'), async (req, res, next) => {
    try {
      const gateway = req.app.locals.leegality;
      if (!gateway?.configured()) {
        return res.status(503).json({ error: 'Leegality is not set up on this deployment.' });
      }

      const documentId = req.body?.document?.documentId;
      const mac = req.body?.mac;
      if (!documentId || !gateway.signed(documentId, mac)) {
        return res.status(400).json({ error: 'Refused.' });
      }
      if (req.body?.eventType !== 'SIGNED') {
        return res.json({ ok: true, ignored: `event is ${req.body?.eventType ?? 'unknown'}` });
      }

      const out = await collectSigned(req, {
        documentId, signerName: req.body?.invitee?.inviteeName,
      });
      if (out.missing) {
        // A document this portal never sent. Said in the trail and nowhere
        // else: it is not ours to file against anybody.
        await req.audit('partner.esign_unknown', 'partner', documentId, {
          actor: GATEWAY_ACTOR,
        });
        return res.json({ ok: true, ignored: 'no paper of ours has that id' });
      }
      if (out.already) return res.json({ ok: true, already: true });
      if (out.notReady) return res.json({ ok: true, ignored: 'not signed yet' });

      await req.audit('partner.esign_signed', 'partner', out.partner.ref, {
        actor: GATEWAY_ACTOR,
        after: { paper: out.row.paper, document_id: documentId, file_id: out.fileId },
      });
      res.json({ ok: true, paper: out.row.paper, file_id: out.fileId });
    } catch (e) { next(e); }
  });

  r.use(needsModule('M05'), withScope('partners'));

  r.get('/',
    authorize('partners', 'read'),
    // No `type` filter: an account has engagements now, which is a list of
    // objects and not a value a query string can filter on. Filtering by way
    // of trading, if it is ever wanted, is a question about the list.
    list({ filterable: ['state', 'territory'], oneOf: ['state'], sort: { name: 1 } }));

  /**
   * One account, with the stage it has reached and what is outstanding.
   *
   * Both are counted from the account itself rather than stored beside it,
   * so there is no stage field to set, none to drift, and a correction moves
   * the stage by itself.
   */
  r.get('/:ref',
    authorize('partners', 'read'),
    async (req, res, next) => {
      try {
        const found = await req.db.findOne('partners', req.scoped({ ref: req.params.ref }));
        if (!found) return notYours(res);
        res.json({
          ...req.redact(found),
          stage: stageOf(found),
          outstanding: outstanding(found),
        });
      } catch (e) { next(e); }
    });

  /**
   * Onboarding an account.
   *
   * Where it grew out of a lead, the lead's credit is copied onto the account
   * here and then left alone. Two names can be on it: the desk that sourced
   * the lead always, and any desk that nurtured it as well — that is the
   * 02-12-2026 rule, and copying it rather than looking it up later is what
   * keeps it true after somebody changes desks or leaves.
   */
  r.post('/',
    authorize('partners', 'create'),
    validate(newPartner),
    async (req, res, next) => {
      try {
        const fromLead = req.body.from_lead ?? null;
        delete req.body.from_lead;

        if (fromLead) {
          const lead = await req.db.findOne('leads', req.scoped({ _id: fromLead }));
          if (!lead) {
            return res.status(400).json({ error: 'No such lead, or it is not yours.' });
          }
          const credit = creditOf(lead);
          req.body.from_lead_id = String(lead._id);
          req.body.sourced_by = credit.sourced_by;
          req.body.sourced_desk = credit.sourced_desk;
          req.body.nurtured_by = credit.nurtured_by;
          req.body.credit_desks = credit.desks;
        }
        return create({ entity: 'partner', refKind: 'partner', scopeField: 'owner_id' })(req, res, next);
      } catch (e) { next(e); }
    });

  r.post('/:ref',
    authorize('partners', 'update'),
    // Before the body is validated, because zod drops a field it does not
    // know about — and a credit limit sent here would have been silently
    // discarded and answered 200, which reads as "done" to whoever sent it.
    // A refusal that says which door to use is worth more than a shrug.
    (req, res, next) => {
      const frozen = Object.keys(req.body ?? {}).filter((k) => FROZEN_FIELDS.includes(k));
      if (!frozen.length) return next();
      const money = frozen.filter((k) => MONEY_FIELDS.includes(k));
      return res.status(403).json({
        code: 'FROZEN',
        error: money.length
          ? `${money.join(', ')} change through Accounts, on this account's terms.`
          : 'Who sourced this account, and what has been signed on it, are evidence. They are not edited.',
      });
    },
    validate(editPartner),
    async (req, res, next) => {
      try {
        const found = await req.db.findOne('partners', req.scoped({ ref: req.params.ref }));
        if (!found) return notYours(res);

        // This used to refuse every edit the moment the account left
        // onboarding, with "its terms change through Accounts, not here."
        // That sentence was only ever true of the terms. It also meant a
        // legal name could not be corrected, a GSTIN that arrived after
        // registration could not be recorded, and a redrawn territory could
        // not be applied — for the life of the account.
        //
        // So the question is no longer "what state is this in" but "who owns
        // this field, and did they say why". Money keeps its own door.
        const { reason, ...patch } = req.body;

        // Only what is actually changing. Sending a whole form back
        // unchanged should not need a Program Head or a reason.
        const changing = Object.keys(patch).filter(
          (k) => JSON.stringify(patch[k]) !== JSON.stringify(found[k]),
        );
        if (!changing.length) return res.json(req.redact(found));

        const may = mayEdit(req.user, changing, found, reason);
        if (!may.ok) {
          return res.status(may.code === 'NEEDS_REASON' ? 400 : 403)
            .json({ error: may.reason, code: may.code });
        }

        // The type and the box level are one fact, and an edit can carry
        // either one alone — so the pair is checked against the account as
        // it will be after the change, not against the payload. The schema
        // cannot do this: it never sees the stored record, so a change to
        // `box_level` with no `type` would read as a level on an account of
        // unknown kind and pass.
        //
        // After the authority check and not before it: somebody who may not
        // touch this account at all should be told that, rather than being
        // told their payload is wrong, which answers a question they were
        // not entitled to ask.
        // How an account trades is checked against the record as it will be
        // after the change, not against the payload — an edit may carry the
        // engagements or leave them alone, and the schema never sees what is
        // stored.
        //
        // After the authority check and not before it: somebody who may not
        // touch this account at all should be told that, rather than being
        // told their payload is wrong, which answers a question they were
        // not entitled to ask.
        const after = { ...found, ...patch };
        const sound = engagementsAreSound(after.engagements);
        if (!sound.ok) {
          return res.status(400).json({ error: sound.reason, code: sound.code });
        }

        const updated = await req.db.update('partners', { _id: found._id }, {
          ...patch, updated_at: new Date(), updated_by: req.user.id,
        });

        // Before and after of the changed fields only, with the reason and
        // who did it. The point of this trail is that a correction made by a
        // head is never read later as the work of the person below them.
        await req.audit('partner.update', 'partner', found.ref, {
          before: Object.fromEntries(changing.map((k) => [k, found[k] ?? null])),
          after: Object.fromEntries(changing.map((k) => [k, updated[k] ?? null])),
          reason: reason ?? null,
        });
        res.json(req.redact(updated));
      } catch (e) { next(e); }
    });

  /**
   * Review. A sales head says the onboarding is complete; this is not the
   * same as approving it, and it deliberately does not make the account live.
   * Recording who reviewed it is what makes the next step attributable.
   */
  /**
   * What this account is charged, read from its own account.
   *
   * 07-12-2026. A channel partner's price screen had been empty since the
   * day it was built: the scope fragment for a partner asks for
   * `partner_id`, which every record they own carries and a price list does
   * not — one list serves every partner of the same customer type, supply
   * type and box way. So the query matched nothing, quietly, and a partner
   * could not see the rate they were being charged anywhere in the portal.
   *
   * The three things that pick the list are on the account, which is why
   * this lives here and not on the price-list collection. Scope is
   * unchanged: the account is found through `req.scoped`, so a partner
   * reaches their own and nobody else's, and a 404 for anything else.
   *
   * It reads the live list rather than any draft, because a draft is a price
   * nobody has agreed to yet, and it says plainly where a product is not
   * priced instead of showing the ₹1 placeholder as if it were a rate.
   */
  r.get('/:ref/rates', authorize('partners', 'read'), async (req, res, next) => {
    try {
      const partner = await req.db.findOne('partners', req.scoped({ ref: req.params.ref }));
      if (!partner) return notYours(res);

      const key = priceListKeyFor({
        customer_type: partner.customer_type ?? (isWhiteLabel(partner) ? 'oem' : 'distributor'),
        supply_type: partner.supply_type_default ?? 'full',
        box_level: boxLevelOf(partner),
      });

      const list = await req.db.findOne('price_lists', { ...key, state: 'live' });
      if (!list) {
        return res.json({
          partner: partner.name, list: null, rates: [],
          note: 'There is no live price list for this account yet.',
        });
      }

      // Every product, so a partner can see what is priced and what is not,
      // rather than a short list that looks complete.
      const byProduct = new Map((list.rates ?? []).map((x) => [x.product, x]));
      const rates = PRODUCT_KEYS.map((product) => {
        const row = byProduct.get(product);
        const priced = row && row.rate_paise !== UNPRICED_PAISE;
        return {
          product,
          rate_paise: priced ? row.rate_paise : null,
          priced: Boolean(priced),
        };
      });

      res.json({
        partner: partner.name,
        list: { name: list.name, in_force_from: list.in_force_from },
        customer_type: key.customer_type,
        supply_type: key.supply_type,
        box_level: key.box_level ?? null,
        rates,
      });
    } catch (e) { next(e); }
  });

  /**
   * A paper signed outside the portal, recorded here.
   *
   * Gaurav, 07-12-2026, having watched the onboarding walked through the
   * screens: keep the status, leave the upload alone for now, and let
   * somebody say the agreement went through. Most of these are signed across
   * a table, and until today an account whose papers were signed on paper
   * could not go live at all — the only road to a signed row was Leegality,
   * and a deployment without Leegality had no road.
   *
   * What makes this not the free-text field of 05-12-2026: it is a named
   * person's own act, audited, with the paper named and the time kept. The
   * row says `signed_outside`, so a reader can always tell which papers the
   * portal holds a signed PDF for and which it has somebody's word for.
   *
   * A paper already signed is not signed twice, and a paper out for
   * signature is left alone — collecting the signed copy from Leegality is
   * the better evidence, and two rows claiming the same paper would leave
   * nothing to say which one the account went live on.
   */
  r.post('/:ref/paper-received',
    authorize('partners', 'update'),
    validate(z.object({
      paper: z.enum(['agreement', 'nda']),
      note: z.string().max(500).optional(),
    })),
    async (req, res, next) => {
      try {
        const partner = await req.db.findOne('partners', req.scoped({ ref: req.params.ref }));
        if (!partner) return notYours(res);

        const rows = partner.esigns ?? [];
        const already = rows.find((e) => e.paper === req.body.paper && e.state === 'signed');
        if (already) {
          return res.status(409).json({
            error: `The ${req.body.paper} is already recorded as signed.`,
            code: 'ALREADY_SIGNED',
          });
        }
        const out = rows.find((e) => e.paper === req.body.paper && e.state === 'sent');
        if (out) {
          return res.status(409).json({
            error: `The ${req.body.paper} is out for signature — collect the signed copy instead.`,
            code: 'ALREADY_SENT',
          });
        }

        const now = new Date();
        const updated = await req.db.update('partners', { _id: partner._id }, {
          esigns: [...rows, {
            paper: req.body.paper,
            // Not a Leegality handle, and says so. The field is required, so
            // it carries something a reader can place rather than a blank.
            document_id: `outside:${req.params.ref}:${req.body.paper}`,
            state: 'signed',
            sent_at: now,
            sent_by: req.user.id,
            signed_at: now,
            signed_by_name: null,
            file_id: null,
            sandbox: false,
            signed_outside: true,
            noted_by: req.user.id,
            noted_at: now,
            note: req.body.note?.trim() || null,
          }],
          updated_at: now,
          updated_by: req.user.id,
        });

        await req.audit('partner.paper_received', 'partner', partner.ref, {
          after: {
            paper: req.body.paper,
            signed_outside: true,
            note: req.body.note?.trim() || null,
          },
        });

        res.status(201).json(req.redact(updated));
      } catch (e) { next(e); }
    });

  /**
   * Send a paper out to be signed.
   *
   * The draft is a PDF already uploaded against this partner — the same
   * partner_doc upload path as every other paper — named here by its file
   * id. It is read out of the file store, base64-encoded and handed to
   * Leegality, which is the one place in this portal a whole file sits in
   * memory: their API takes the document inside a JSON body and there is no
   * streaming alternative. Hence the cap, which is well under their 15 MB,
   * because base64 adds a third again and two of these at once on a 512 MB
   * instance is the instance.
   *
   * One paper may be out for signature at a time. Sending the agreement
   * twice would leave two documents live and two signed copies arriving,
   * and nothing to say which one the account went live on.
   */
  r.post('/:ref/esign',
    authorize('partners', 'update'),
    validate(z.object({
      paper: z.enum(['agreement', 'nda']),
      file_id: z.string().min(1),
      signer_name: z.string().min(2).max(255),
      signer_email: z.string().email().optional(),
      signer_phone: z.string().min(8).max(20).optional(),
    }).refine((v) => v.signer_email || v.signer_phone, {
      message: 'A signer needs an email address or a phone number.',
    })),
    async (req, res, next) => {
      try {
        const gateway = req.app.locals.leegality;
        if (!gateway?.configured()) {
          return res.status(503).json({ error: 'Leegality is not set up on this deployment.' });
        }

        const partner = await req.db.findOne('partners', req.scoped({ ref: req.params.ref }));
        if (!partner) return notYours(res);

        const out = (partner.esigns ?? []).find(
          (e) => e.paper === req.body.paper && e.state === 'sent',
        );
        if (out) {
          return res.status(409).json({
            error: `The ${req.body.paper} is already out for signature.`,
            code: 'ALREADY_SENT',
            document_id: out.document_id,
          });
        }

        // The draft has to be this partner's own paper, not any file whose
        // id somebody happens to know.
        const draft = await req.db.findOne('files', {
          _id: req.body.file_id, partner_id: String(partner._id), kind: 'partner_doc',
        });
        if (!draft) return notYours(res);
        if (draft.content_type !== 'application/pdf') {
          return res.status(415).json({ error: 'Only a PDF can be sent for signature.' });
        }
        if ((draft.size_bytes ?? 0) > MOST_WE_SEND) {
          return res.status(413).json({
            error: `A paper sent for signature must be under ${Math.floor(MOST_WE_SEND / (1024 * 1024))} MB.`,
          });
        }

        const held = await req.files.get(req.body.file_id);
        if (!held) return res.status(404).json({ error: 'The draft is no longer in the file store.' });
        const chunks = [];
        for await (const chunk of held.stream) chunks.push(chunk);
        const pdf = Buffer.concat(chunks);

        const sent = await gateway.send({
          name: `${partner.ref} ${req.body.paper}`,
          pdfBase64: pdf.toString('base64'),
          irn: `${partner.ref}:${req.body.paper}`,
          invitees: [{
            name: req.body.signer_name,
            email: req.body.signer_email,
            phone: req.body.signer_phone,
          }],
        });

        const now = new Date();
        await req.db.update('partners', { _id: partner._id }, {
          esigns: [...(partner.esigns ?? []), {
            paper: req.body.paper,
            document_id: sent.documentId,
            state: 'sent',
            sent_at: now,
            sent_by: req.user.id,
            sandbox: Boolean(gateway.sandbox),
          }],
          updated_at: now,
          updated_by: req.user.id,
        });

        // The trail says what was sent to whom. Not the signing URL: it is
        // a bearer link to a document, and an audit trail is read by more
        // people than the ones who may open it.
        await req.audit('partner.esign_sent', 'partner', partner.ref, {
          after: {
            paper: req.body.paper,
            document_id: sent.documentId,
            signer: req.body.signer_name,
            sandbox: Boolean(gateway.sandbox),
          },
        });

        res.status(201).json({
          document_id: sent.documentId,
          sandbox: Boolean(gateway.sandbox),
          invitees: sent.invitees,
        });
      } catch (e) { next(e); }
    });

  /**
   * Ask Leegality now, rather than waiting to be told.
   *
   * A webhook that never arrives — not configured, blocked, or not on this
   * plan — would otherwise leave an account stuck in onboarding with no way
   * forward from inside the portal. This is that way forward, and it runs
   * the same collection the webhook does.
   */
  r.post('/:ref/esign/check',
    authorize('partners', 'update'),
    async (req, res, next) => {
      try {
        const gateway = req.app.locals.leegality;
        if (!gateway?.configured()) {
          return res.status(503).json({ error: 'Leegality is not set up on this deployment.' });
        }
        const partner = await req.db.findOne('partners', req.scoped({ ref: req.params.ref }));
        if (!partner) return notYours(res);

        const waiting = (partner.esigns ?? []).filter((e) => e.state === 'sent');
        if (!waiting.length) return res.json({ checked: 0, signed: [] });

        const signed = [];
        for (const row of waiting) {
          let out;
          try {
            out = await collectSigned(req, { documentId: row.document_id });
          } catch {
            // Not signed yet is an error from Leegality, not a fault here.
            continue;
          }
          if (out?.signed) {
            signed.push({ paper: out.row.paper, file_id: out.fileId });
            await req.audit('partner.esign_signed', 'partner', partner.ref, {
              after: { paper: out.row.paper, document_id: row.document_id, file_id: out.fileId },
            });
          }
        }
        res.json({ checked: waiting.length, signed });
      } catch (e) { next(e); }
    });

  /**
   * The commercial terms on an account: what it may owe, and how long it has.
   *
   * These two have been on the partner record since the beginning and
   * nothing could write them — the edit route never carried them, and the
   * house defaults are spine constants that nobody had decided. So an
   * invoice came out with no due date and a credit limit of zero, and there
   * was no screen anywhere that could change either.
   *
   * Under money rather than partners, deliberately. A credit limit is a
   * decision about risk and a payment term is a decision about cash; both
   * belong to whoever answers for the money, not to whoever won the
   * account. Sales can open an account and never set what it may owe.
   *
   * Rupees in, paise stored, converted once here at the edge like every
   * other money field in the portal.
   */
  r.post('/:ref/terms',
    authorize('money', 'update'),
    validate(z.object({
      credit_limit_rupees: z.number().int().min(0).optional(),
      payment_terms_days: z.number().int().min(0).max(365).optional(),
      // The account's own price list. It sat on the partner record with no
      // route anywhere that wrote it, so it could only ever be null — a dead
      // field that looked like a working one. It belongs here, with the rest
      // of what the account is charged.
      price_list_ref: z.string().min(1).nullish(),
      reason: z.string().min(5),
    }).refine(
      (v) => v.credit_limit_rupees !== undefined
        || v.payment_terms_days !== undefined
        || v.price_list_ref !== undefined,
      { message: 'Say which term is changing.' },
    )),
    async (req, res, next) => {
      try {
        const found = await req.db.findOne('partners', req.scoped({ ref: req.params.ref }));
        if (!found) return notYours(res);

        const now = new Date();
        const patch = { updated_at: now, updated_by: req.user.id };
        if (req.body.credit_limit_rupees !== undefined) {
          patch.credit_limit_paise = req.body.credit_limit_rupees * 100;
        }
        if (req.body.payment_terms_days !== undefined) {
          patch.payment_terms_days = req.body.payment_terms_days;
        }
        if (req.body.price_list_ref !== undefined) {
          if (req.body.price_list_ref === null) {
            patch.price_list_id = null;
          } else {
            // Named by its own name, not by a database id: this is a term
            // somebody reads aloud on a call with the partner.
            const pl = await req.db.findOne('price_lists', {
              name: req.body.price_list_ref,
            });
            if (!pl) return res.status(400).json({ error: 'No such price list.' });
            if (pl.state !== 'live') {
              return res.status(409).json({
                error: `Price list ${pl.name} is ${pl.state}. An account is not put on a list that is not in force.`,
                code: 'WRONG_STATE',
              });
            }
            patch.price_list_id = String(pl._id);
          }
        }
        await req.db.update('partners', { _id: found._id }, patch);

        // Before and after both, with the reason. A credit limit that moved
        // and nobody can say when or why is the thing an auditor asks about.
        await req.audit('partner.terms', 'partner', found.ref, {
          before: {
            credit_limit_paise: found.credit_limit_paise ?? 0,
            payment_terms_days: found.payment_terms_days ?? null,
            price_list_id: found.price_list_id ?? null,
          },
          after: {
            credit_limit_paise: patch.credit_limit_paise ?? found.credit_limit_paise ?? 0,
            payment_terms_days: patch.payment_terms_days ?? found.payment_terms_days ?? null,
            price_list_id: patch.price_list_id !== undefined
              ? patch.price_list_id : (found.price_list_id ?? null),
          },
          reason: req.body.reason,
        });

        res.json(req.redact({ ...found, ...patch }));
      } catch (e) { next(e); }
    });

  r.post('/:ref/review',
    authorize('partners', 'approve'),
    validate(z.object({ note: z.string().optional() })),
    async (req, res, next) => {
      try {
        const found = await req.db.findOne('partners', req.scoped({ ref: req.params.ref }));
        if (!found) return notYours(res);
        if (found.state !== 'in_onboarding') {
          return res.status(409).json({ error: 'Only an onboarding is reviewed.', code: 'WRONG_STATE' });
        }
        if (found.reviewed_by === req.user.id) {
          return res.json(req.redact(found));
        }

        const updated = await req.db.update('partners', { _id: found._id }, {
          reviewed_by: req.user.id,
          reviewed_at: new Date(),
          review_note: req.body.note ?? null,
          updated_at: new Date(),
          updated_by: req.user.id,
        });
        await req.audit('partner.review', 'partner', found.ref, { after: req.user.id });
        res.json(req.redact(updated));
      } catch (e) { next(e); }
    });

  // Live, on hold, dormant, closed. The guards decide, not this route, and
  // the lifecycle's own list decides who: the program head empanels, and
  // nobody signs after her.
  r.post('/:ref/state',
    authorizeMove('partners'),
    validate(z.object({ to: z.string().min(1), reason: z.string().optional() })),
    changeState({ entity: 'partner' }));

  // --- the brand a white-label partner is known by -------------------------
  //
  // Who does what here, and why it falls this way. The kit is built on our
  // side — the access grid gives a channel partner Read in the partners
  // area, so the assets are entered by whoever is handling the account. What
  // is the partner's, and could not be anybody else's, is the signing off:
  // the proof and the printed sample are approved by them, through the
  // lifecycle, because they are what their customers will judge them by.
  //
  // If a partner is ever to upload its own artwork, that is a row in the
  // access grid and a decision, not a line of code here.

  /** The kit in force, and the ones it replaced. */
  r.get('/:ref/brand',
    authorize('partners', 'read'),
    async (req, res, next) => {
      try {
        const partner = await req.db.findOne('partners', req.scoped({ ref: req.params.ref }));
        if (!partner) return notYours(res);
        const { rows } = await req.db.find('brand_kits',
          req.scopedFor('brand_kits', { partner_id: String(partner._id) }),
          { sort: { version: -1 }, limit: 50 });
        res.json({
          white_label: isWhiteLabel(partner),
          // Which of the three ways, so the screen knows how much of a kit
          // to ask for: a printed box needs the words and no artwork.
          box_level: boxLevelOf(partner),
          current: rows.find((k) => k.state !== 'superseded') ?? null,
          history: rows,
        });
      } catch (e) { next(e); }
    });

  /**
   * A new version of the kit.
   *
   * Never an edit of an approved one: boxes were printed from that, and a
   * logo changed underneath them would make every one of those boxes
   * unexplainable. The version number is one past the highest there has
   * ever been, including superseded ones, so a version number is never
   * reused.
   */
  r.post('/:ref/brand',
    authorize('partners', 'update'),
    validate(z.object({
      brand_name: z.string().min(2).max(120),
      support_contact: z.string().min(5).max(120).nullish(),
    })),
    async (req, res, next) => {
      try {
        const partner = await req.db.findOne('partners', req.scoped({ ref: req.params.ref }));
        if (!partner) return notYours(res);
        if (!isWhiteLabel(partner)) {
          return res.status(409).json({
            error: 'This is not a white-label account. Its boxes carry our brand.',
            code: 'WRONG_STATE',
          });
        }

        const { rows } = await req.db.find('brand_kits',
          req.scopedFor('brand_kits', { partner_id: String(partner._id) }),
          { sort: { version: -1 }, limit: 1 });
        const open = rows.find((k) => !['approved', 'superseded'].includes(k.state));
        if (open) {
          return res.status(409).json({
            error: `Version ${open.version} is still being worked on.`,
            code: 'ALREADY_OPEN',
          });
        }

        req.body.version = (rows[0]?.version ?? 0) + 1;
        return create({
          entity: 'brand_kit',
          refKind: null,
          scopeField: null,
          collection: 'brand_kits',
          fixed: { partner_id: String(partner._id) },
        })(req, res, next);
      } catch (e) { next(e); }
    });

  /**
   * The assets, onto a draft.
   *
   * Each file is checked to be this partner's own and of the right kind —
   * a logo that is not vector, or artwork that is somebody else's upload,
   * is refused here rather than at the press.
   */
  r.post('/:ref/brand/:version',
    authorize('partners', 'update'),
    validate(z.object({
      brand_name: z.string().min(2).max(120).optional(),
      support_contact: z.string().min(5).max(120).nullish(),
      logo_file_id: z.string().nullish(),
      dieline_file_id: z.string().nullish(),
      artwork_file_id: z.string().nullish(),
      proof_file_id: z.string().nullish(),
      sample_photo_file_id: z.string().nullish(),
      prepress_note: z.string().max(2000).nullish(),
      logo_reversed_file_id: z.string().nullish(),
      logo_min_mm: z.number().min(1).max(500).nullish(),
      logo_clear_space_mm: z.number().min(0).max(100).nullish(),
      logo_prohibited: z.string().max(500).nullish(),
      approver_name: z.string().min(2).max(120).nullish(),
      approver_contact: z.string().min(5).max(120).nullish(),
      // A declaration, not a date. Sending `true` records who said it and
      // when, from the portal's own clock — the same shape as every other
      // declaration here. A caller cannot backdate one.
      rights_declared: z.literal(true).optional(),
      colours: z.array(z.object({
        name: z.string().min(1).max(60),
        pantone: z.string().max(40).nullish(),
        cmyk: z.string().max(40).nullish(),
      })).max(12).optional(),
      text_lines: z.array(z.string().max(200)).max(12).optional(),
    })),
    async (req, res, next) => {
      try {
        const partner = await req.db.findOne('partners', req.scoped({ ref: req.params.ref }));
        if (!partner) return notYours(res);
        const kit = await req.db.findOne('brand_kits', req.scopedFor('brand_kits', {
          partner_id: String(partner._id), version: Number(req.params.version),
        }));
        if (!kit) return notYours(res);
        if (['approved', 'superseded'].includes(kit.state)) {
          return res.status(409).json({
            error: 'An approved kit is not edited. Start a new version.',
            code: 'WRONG_STATE',
          });
        }

        // Every file named has to be this partner's, and of the kind the
        // field is for. The kinds themselves — vector only for a logo, and
        // so on — are in the spine, and the upload refused anything else
        // long before here.
        const KIND = {
          logo_file_id: 'brand_logo',
          logo_reversed_file_id: 'brand_logo',
          artwork_file_id: 'brand_artwork',
          proof_file_id: 'brand_proof',
          sample_photo_file_id: 'brand_proof',
          dieline_file_id: 'dieline',
        };
        for (const [field, kind] of Object.entries(KIND)) {
          const id = req.body[field];
          if (!id) continue;
          const file = await req.db.findOne('files', {
            _id: id, partner_id: String(partner._id), kind,
          });
          if (!file) {
            return res.status(400).json({
              error: `That file is not this account's ${FILE_KINDS[kind].name.toLowerCase()}.`,
            });
          }
        }

        const { rights_declared: declared, ...patch } = req.body;
        if (declared) {
          patch.rights_declared_by = req.user.id;
          patch.rights_declared_at = new Date();
        }

        const updated = await req.db.update('brand_kits', { _id: kit._id }, {
          ...patch, updated_at: new Date(), updated_by: req.user.id,
        });
        await req.audit('brand_kit.update', 'brand_kit', `${partner.ref} v${kit.version}`, {
          before: kit, after: updated,
        });
        res.json(req.redact(updated));
      } catch (e) { next(e); }
    });

  /**
   * The gates. Each one is a move, and the lifecycle decides who may make it
   * — which is how the partner comes to approve its own proof and sample
   * without holding Write in this area.
   */
  r.post('/:ref/brand/:version/state',
    authorizeMove('partners'),
    validate(z.object({ to: z.string().min(1), reason: z.string().optional() })),
    async (req, res, next) => {
      try {
        const partner = await req.db.findOne('partners', req.scoped({ ref: req.params.ref }));
        if (!partner) return notYours(res);
        const kit = await req.db.findOne('brand_kits', req.scopedFor('brand_kits', {
          partner_id: String(partner._id), version: Number(req.params.version),
        }));
        if (!kit) return notYours(res);

        const out = move('brand_kit', kit, req.body.to, req.user, { reason: req.body.reason });
        if (!out.ok) {
          const status = out.code === 'NOT_YOURS_TO_MOVE' ? 403 : 409;
          return res.status(status).json({ error: out.reason, code: out.code });
        }

        const patch = { ...out.patch, updated_at: new Date(), updated_by: req.user.id };
        if (req.body.to === 'draft') patch.rejected_reason = req.body.reason ?? null;
        if (req.body.to === 'approved') {
          patch.approved_at = new Date();
          patch.approved_by = req.user.id;
        }
        const updated = await req.db.update('brand_kits', { _id: kit._id }, patch);

        // Approving this one retires the last. One kit is in force at a
        // time, and a box records which version printed it.
        if (req.body.to === 'approved') {
          await req.db.updateMany('brand_kits', {
            partner_id: String(partner._id),
            state: 'approved',
            version: { $ne: kit.version },
          }, { state: 'superseded', updated_at: new Date(), updated_by: req.user.id });

          // And the template fee, once per account (Gaurav, 06-12-2026: one
          // fixed price for the template work). The moment it is charged is
          // the approval, because that is when the work they are paying for
          // has been done and accepted — not when they chose the box way,
          // which is a decision anybody can take back before any artwork is
          // drawn.
          //
          // "Once" is counted from the lines that exist rather than kept as
          // a flag on the account: a flag can be edited, and a partner who
          // redraws their artwork and gets a second kit version would be
          // charged again by anything that only looked at the kit.
          //
          // Read unscoped, deliberately. Scope answers "may this person see
          // this record", and the person approving a kit is usually the
          // partner, who holds nothing in the money area. Asked through
          // their scope this question comes back empty every time — which
          // does not mean no fee was raised, it means they cannot see it,
          // and the account would be charged ₹5,000 again on every version.
          // A wrong answer here takes money; nothing read reaches the
          // response.
          const { rows: already } = await req.db.find('invoice_lines', {
            partner_id: String(partner._id),
            product: BRANDING_PRODUCTS.setup,
          }, { limit: 1 });

          const line = setupLine(partner, already.length > 0);
          if (line) {
            // A fee that cannot be raised must not stop a kit being
            // approved: the artwork is correct either way, and a box held
            // back over a billing failure is a box the factory cannot make.
            // It is said out loud instead, in the audit trail.
            try {
              await invoiceForCharges(req, { partner, lines: [line] });
            } catch (err) {
              await req.audit('invoice.failed', 'partner', partner.ref, {
                after: { for: BRANDING_PRODUCTS.setup, why: err.message },
              });
            }
          }
        }

        await req.audit(out.audit.action, 'brand_kit', `${partner.ref} v${kit.version}`, {
          before: out.audit.before, after: out.audit.after, reason: req.body.reason,
        });
        res.json(req.redact(updated));
      } catch (e) { next(e); }
    });

  return r;
}
