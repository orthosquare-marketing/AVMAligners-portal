// The handlers.
//
// Four of them cover most of this portal, because every collection is read,
// listed, created and moved in the same shape. A route that needs something
// else writes its own handler — but it starts from these, so the four steps
// stay in the same order everywhere and a reviewer checking a new route only
// has to look at what is different.

import {
  move, makeRef, REFS, seqKey, startStateOf,
  searchableFor, searchQuery, sortBy, couldBeATypo, SORTABLE,
} from '@avm/core';
import { notYours } from './middleware.js';

/**
 * Where each parent lives, and what to call it on the row.
 *
 * One lookup per parent type per page, never one per row: a page of 25 rows
 * collects the distinct ids, asks once, and attaches the name. A table of 25
 * rows showing two parents is three reads in total.
 */
const PARENTS = {
  partner:  { from: 'partners',  key: 'partner_id',  as: 'partner',  label: 'name' },
  dentist:  { from: 'dentists',  key: 'dentist_id',  as: 'dentist',  label: 'name' },
  patient:  { from: 'patients',  key: 'patient_id',  as: 'patient',  label: 'patient_name', alt: 'patient_code' },
  case:     { from: 'cases',     key: 'case_id',     as: 'case',     label: 'ref' },
  order:    { from: 'print_orders', key: 'order_id', as: 'order',    label: 'ref' },
};

/**
 * Hang the parent's name and reference on each row.
 *
 * Every row shows what it belongs to, so a person reading a table knows what
 * they are looking at without opening anything: "BT-0129" tells the floor
 * nothing, "BT-0129 · Sample Patient A" tells them what is in front of them.
 *
 * Two rules carried from the rest of the portal. The row carries a name and
 * a reference a person can read aloud, never a database id. And the parent
 * goes through the same redaction as everything else, so a role that may not
 * read a patient's name gets the mask here too rather than a hole in the
 * one place nobody thought to check.
 */
async function attachParents(req, rows, want) {
  if (!want?.length || !rows.length) return;

  for (const name of want) {
    const p = PARENTS[name];
    if (!p) continue;

    const ids = [...new Set(rows.map((r) => r[p.key]).filter(Boolean).map(String))];
    if (!ids.length) continue;

    // Scoped like any other read. A parent outside the viewer's scope simply
    // does not come back, and the row shows nothing rather than a name the
    // viewer was never allowed to see.
    const { rows: found } = await req.db.find(p.from, req.scopedFor(p.from, { _id: { $in: ids } }),
      { limit: ids.length });
    const by = new Map(found.map((f) => [String(f._id), req.redact(f)]));

    for (const row of rows) {
      const parent = by.get(String(row[p.key]));
      if (!parent) continue;
      row[p.as] = {
        ref: parent.ref ?? null,
        name: parent[p.label] ?? parent[p.alt] ?? parent.ref ?? null,
      };
    }
  }
}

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

    // The drill-down. `?partner=CP-0001` rather than `?partner_id=<id>`,
    // because the address is a thing a person reads aloud, pastes into a
    // message and bookmarks — and because a database id in a URL is the
    // same id in front of a person that the rest of the portal refuses to
    // show. The reference is looked up through scope, so a reference
    // outside the viewer's world narrows the list to nothing rather than
    // widening it to somebody else's rows.
    for (const [param, p] of Object.entries(opts.byRef ?? {})) {
      const ref = req.query[param];
      if (!ref) continue;
      const parent = await req.db.findOne(p.from, req.scopedFor(p.from, { ref: String(ref) }));
      // A reference that is not this viewer's is an empty table, not a
      // refusal — the same answer the portal gives everywhere else, and the
      // one that says nothing about whether the record exists.
      filter[p.key] = parent ? String(parent._id) : '_no_such_parent';
    }

    // The search box. One `q` for the whole table: every word must match,
    // each word anywhere inside any field this role may read. The fields are
    // filtered by the same rules that mask the columns, so a role can never
    // search by something the screen would refuse to show it.
    const fields = searchableFor(req.user?.role, req.collection);
    const search = searchQuery(req.query.q, fields);
    const query = search ? { ...filter, ...search } : filter;

    // The column headings. `sort` names a column this table allows and `dir`
    // which way; anything else falls back, because a sort key is a database
    // field name and the request does not get to choose those.
    const sort = sortBy(req.collection, req.query.sort, req.query.dir,
      opts.sort ?? { created_at: -1 });

    let { rows, total } = await req.db.find(req.collection, req.scoped(query), {
      sort,
      skip: (page - 1) * limit,
      limit,
    });

    // Typo tolerance, asked for on 06-12-2026 — but only as a rescue.
    //
    // Forgiving a mistake in every search would cost precision in the common
    // case, where the person spelt it right: `saili` would start returning
    // "Sailesh" too, and a list that gets vaguer as you type more is worse
    // than one that finds nothing. So the exact search runs first, and only
    // when it finds nothing at all does the search run again allowing one
    // mistake per word. The answer says which of the two the rows came
    // from, and the screen tells the person — otherwise a near-miss looks
    // like a hit and somebody acts on the wrong record.
    let forgave = false;
    if (search && total === 0 && couldBeATypo(req.query.q)) {
      const near = searchQuery(req.query.q, fields, { fuzzy: true });
      const again = await req.db.find(req.collection, req.scoped({ ...filter, ...near }), {
        sort,
        skip: (page - 1) * limit,
        limit,
      });
      if (again.total > 0) {
        ({ rows, total } = again);
        forgave = true;
      }
    }

    // Figures counted from rows that exist, added before redaction so the
    // redaction rules apply to them exactly as they do to a stored field.
    // A case's cost is the one so far: it lives on the invoice lines, which
    // are the evidence, and the copy the case used to carry was never
    // written by anything — so the column showed "—" to Accounts while the
    // invoice screen knew the figure for the same case.
    if (opts.enrich) await opts.enrich(req, rows);

    const shown = rows.map((r) => req.redact(r));
    await attachParents(req, shown, opts.with);

    res.json({
      rows: shown,
      total,
      page,
      limit,
      // What the screen needs to draw its own controls, rather than keeping
      // a second copy of these lists in the front end where they would drift
      // from the ones the server actually enforces.
      searchable: fields,
      // True when nothing matched what was typed and these are the near
      // misses. The screen says so above the table.
      forgave,
      sortable: SORTABLE[req.collection] ?? [],
      sorted: { key: Object.keys(sort)[0], dir: Object.values(sort)[0] === 1 ? 'asc' : 'desc' },
    });
  } catch (e) { next(e); }
};

/** GET /things/:ref — one record, by the reference a person can read aloud. */
export const get = (opts = {}) => async (req, res, next) => {
  try {
    const found = await req.db.findOne(req.collection, req.scoped({ ref: req.params.ref }));
    if (!found) return notYours(res);           // never 403 — see middleware
    // The same hook the list takes, and the same reason: one counted figure,
    // worked out in one place, whichever route the reader came through.
    if (opts.enrich) await opts.enrich(req, [found]);

    const shown = req.redact(found);
    // And the same parents as the list.
    //
    // Gaurav, 07-12-2026: "I can't see patient's name, dentist's name when we
    // see cases and records and treatment plans." He was right, and this was
    // half of why: the list attached the patient and the dentist, and opening
    // one record attached nothing at all — so the table had the names and the
    // panel you opened from it did not. The reader goes from seeing a name to
    // seeing a code by clicking on it, which reads as the portal losing
    // track of what it just showed them.
    await attachParents(req, [shown], opts.with);
    res.json(shown);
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
/*
 * `extra` is a patch the route supplies, written with the state change and
 * only if the move is allowed.
 *
 * It is for a value that *is* the move rather than a reason for it — the
 * answer a dentist gives a planner's clinical question, say. Written before
 * the call it would survive a refused move; written after, by the route,
 * it would be a second write that can fail on its own. The rule still owns
 * `state`, `state_changed_*` and `state_reason`: those are set after `extra`
 * below, so a route cannot quietly write a state string through this door.
 */
export const changeState = ({ entity, context, extra }) => async (req, res, next) => {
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

    const patch = {
      ...(extra ? await extra(req, found) : {}),
      ...r.patch,
      updated_at: new Date(),
      updated_by: req.user.id,
    };
    const updated = await req.db.update(req.collection, req.scoped({ ref: req.params.ref }), patch);

    await req.audit(r.audit.action, r.audit.entity, r.audit.id, {
      before: r.audit.before, after: r.audit.after,
      entity_id: r.audit.entity_id, reason: ctx.reason,
    });

    res.json(req.redact(updated));
  } catch (e) { next(e); }
};
