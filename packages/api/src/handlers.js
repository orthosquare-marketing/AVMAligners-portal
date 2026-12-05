// The handlers.
//
// Four of them cover most of this portal, because every collection is read,
// listed, created and moved in the same shape. A route that needs something
// else writes its own handler — but it starts from these, so the four steps
// stay in the same order everywhere and a reviewer checking a new route only
// has to look at what is different.

import { move, makeRef, REFS, seqKey, startStateOf } from '@avm/core';
import { notYours } from './middleware.js';

/** GET /things — the list, scoped, paged and redacted. */
export const list = (opts = {}) => async (req, res, next) => {
  try {
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || 25));

    // A filter is an exact match unless the route has named that key in
    // `oneOf`, where a comma means "any of these". Only the named keys get
    // that reading: a territory is quite reasonably called "Mumbai, Thane",
    // and splitting every filter on commas would quietly turn one territory
    // into two that do not exist. A screen that shows two states of one thing
    // side by side — an onboarding and the proposal it becomes — is the
    // reason this exists.
    const filter = {};
    const oneOf = opts.oneOf ?? [];
    for (const key of opts.filterable ?? []) {
      const given = req.query[key];
      if (given === undefined) continue;
      if (oneOf.includes(key) && String(given).includes(',')) {
        const many = String(given).split(',').map((v) => v.trim()).filter(Boolean);
        if (many.length) filter[key] = { $in: many };
        continue;
      }
      filter[key] = given;
    }

    const { rows, total } = await req.db.find(req.collection, req.scoped(filter), {
      sort: opts.sort ?? { created_at: -1 },
      skip: (page - 1) * limit,
      limit,
    });

    res.json({ rows: rows.map((r) => req.redact(r)), total, page, limit });
  } catch (e) { next(e); }
};

/** GET /things/:ref — one record, by the reference a person can read aloud. */
export const get = () => async (req, res, next) => {
  try {
    const found = await req.db.findOne(req.collection, req.scoped({ ref: req.params.ref }));
    if (!found) return notYours(res);           // never 403 — see middleware
    res.json(req.redact(found));
  } catch (e) { next(e); }
};

/**
 * POST /things — create.
 *
 * The reference is allocated here and not by the caller, so two people
 * creating a case in the same second cannot both be handed AVM-2026-0884.
 * The stamp and the scope are set from the signed-in user, never from the
 * body: a partner_id arriving in a request body is somebody trying to file a
 * record against another partner.
 */
export const create = ({ entity, refKind, scopeField, initialState, fixed, after, collection }) => async (req, res, next) => {
  try {
    const now = new Date();
    const doc = { ...req.body };

    delete doc.partner_id;                      // set below, from the token
    delete doc.created_by;
    delete doc.created_at;

    // The opening state comes from the spine, whatever arrived in the body.
    // Set here rather than left to a schema default, so the behaviour does
    // not depend on which store is underneath — a difference between the
    // tested path and the running path is worse than no test.
    //
    // A few collections have no lifecycle of their own (a price list, a
    // territory); they pass entity: null and keep whatever state their own
    // route set.
    const opening = entity ? startStateOf(entity) : initialState;
    if (opening) {
      doc.state = opening;
      doc.state_changed_at = now;
      doc.state_changed_by = req.user.id;
    }

    if (scopeField === 'partner_id') doc.partner_id = req.user.partner_id;
    if (scopeField === 'owner_id') doc.owner_id = req.user.id;

    // Fields the route worked out for itself, applied after the body has
    // been stripped. A case raised by a dentist carries the partner from
    // their chair rather than from their token, because a dentist has no
    // partner on their token and should not be asked to type one.
    if (fixed) Object.assign(doc, await (typeof fixed === 'function' ? fixed(req) : fixed));

    if (refKind && REFS[refKind]) {
      // seqKey, not a year on everything: a reference with no year in its
      // shape must not restart in January.
      const seq = await req.db.nextSeq(seqKey(refKind, now));
      doc.ref = makeRef(refKind, seq, { date: now });
    }

    doc.created_at = now;
    doc.created_by = req.user.id;
    doc.updated_at = now;
    doc.updated_by = req.user.id;

    // Normally the route's own collection, set by withScope. A route that
    // hangs a second kind of record off its own — a partner's brand kit
    // under the partner routes — names the other one here, rather than
    // writing a near-copy of this handler.
    const into = collection ?? req.collection;
    const created = await req.db.insert(into, doc);

    // Records that come into existence with this one, written before the
    // caller is told the parent exists. A print order's sets are the case:
    // the order covering "upper 4 to 18" and the fifteen trays it covers are
    // one act, and a caller told the order succeeded while the trays were
    // missing would have no way to know.
    //
    // There are no transactions in this portal and nothing here deletes, so
    // this does not unwind the parent on failure. What it does instead is
    // make the write safe to repeat: the hook reconciles rather than
    // inserts blindly, so raising the same order again completes what is
    // missing rather than doubling it.
    if (after) await after(req, created);

    await req.audit('create', entity ?? into, created.ref ?? created._id, { after: created });
    res.status(201).json(req.redact(created));
  } catch (e) { next(e); }
};

/**
 * POST /things/:ref/state — the only way anything changes state.
 *
 * There is no PATCH that sets state and no route that writes a state string.
 * The move is decided by the lifecycle table, the guards run against this
 * record and the context the route assembles, and the patch comes back from
 * the rule rather than being built here.
 */
export const changeState = ({ entity, context }) => async (req, res, next) => {
  try {
    const found = await req.db.findOne(req.collection, req.scoped({ ref: req.params.ref }));
    if (!found) return notYours(res);

    const to = req.body?.to;
    if (!to) return res.status(400).json({ error: 'Say which state to move to.' });

    // Whatever the guards need, fetched by the route that knows how.
    const ctx = {
      now: new Date().toISOString(),
      reason: req.body?.reason,
      ...(context ? await context(req, found) : {}),
    };

    const r = move(entity, found, to, req.user, ctx);
    if (!r.ok) {
      // 409: the request is well formed and the user is allowed in principle;
      // this record is not in a state where it can happen. That is a
      // different thing from 403, and the interface shows it differently.
      const status = r.code === 'NOT_YOURS_TO_MOVE' ? 403 : 409;
      return res.status(status).json({ error: r.reason, code: r.code });
    }

    const patch = { ...r.patch, updated_at: new Date(), updated_by: req.user.id };
    const updated = await req.db.update(req.collection, req.scoped({ ref: req.params.ref }), patch);

    await req.audit(r.audit.action, r.audit.entity, r.audit.id, {
      before: r.audit.before, after: r.audit.after,
      entity_id: r.audit.entity_id, reason: ctx.reason,
    });

    res.json(req.redact(updated));
  } catch (e) { next(e); }
};
