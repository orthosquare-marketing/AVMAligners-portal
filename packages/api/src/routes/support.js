// Tickets and controlled documents.
//
// Two unrelated things that happen to share a desk. Tickets are how a partner
// tells us something is wrong; controlled documents are how the floor knows
// what it is meant to be doing. The second is a certification clause, not an
// administrative nicety: ISO 13485 4.2.4 asks you to prove a superseded
// instruction was withdrawn, not merely replaced in a folder.

import { Router } from 'express';
import { z } from 'zod';

import { move, makeRef, SETTINGS , seqKey } from '@avm/core';
import { authorize, withScope, needsModule, notYours } from '../middleware.js';
import { list, get } from '../handlers.js';

const validate = (schema) => (req, res, next) => {
  const r = schema.safeParse(req.body);
  if (!r.success) return next(r.error);
  req.body = r.data;
  next();
};

// ---------------------------------------------------------------------------
// M24 · Tickets
// ---------------------------------------------------------------------------

export function ticketRoutes() {
  const r = Router();
  r.use(needsModule('M24'), withScope('tickets'));

  r.get('/', authorize('support', 'read'),
    list({ filterable: ['state', 'type', 'owner_id'], sort: { respond_by: 1 } }));

  r.get('/:ref', authorize('support', 'read'), get());

  r.post('/', authorize('support', 'create'),
    validate(z.object({
      type: z.enum(['product', 'it', 'building', 'equipment', 'billing', 'other']),
      subject: z.string().min(5),
      body: z.string().optional(),
      case_id: z.string().nullish(),
      box_id: z.string().nullish(),
    })),
    async (req, res, next) => {
      try {
        const seq = await req.db.nextSeq(seqKey('ticket'));
        const now = new Date();

        const created = await req.db.insert('tickets', {
          ref: makeRef('ticket', seq),
          // A partner's ticket carries its partner; a staff ticket carries
          // none, which is how the two lists stay apart.
          partner_id: req.user.partner_id ?? null,
          type: req.body.type,
          raised_by: req.user.id,
          subject: req.body.subject,
          body: req.body.body ?? null,
          case_id: req.body.case_id ?? null,
          box_id: req.body.box_id ?? null,
          owner_id: null,
          respond_by: null,
          resolution: null,
          closed_at: null,
          state: 'open',
          state_changed_at: now,
          state_changed_by: req.user.id,
          created_at: now,
          created_by: req.user.id,
          updated_at: now,
          updated_by: req.user.id,
        });

        await req.audit('ticket.raise', 'ticket', created.ref, { after: req.body.type });
        res.status(201).json(req.redact(created));
      } catch (e) { next(e); }
    });

  /** Taking a ticket, and promising a response by a date. */
  r.post('/:ref/own', authorize('support', 'update'),
    validate(z.object({ respond_by: z.coerce.date().nullish() })),
    async (req, res, next) => {
      try {
        const found = await req.db.findOne('tickets', req.scoped({ ref: req.params.ref }));
        if (!found) return notYours(res);
        const updated = await req.db.update('tickets', { _id: found._id }, {
          owner_id: req.user.id,
          respond_by: req.body.respond_by ?? found.respond_by,
          updated_at: new Date(),
          updated_by: req.user.id,
        });
        await req.audit('ticket.own', 'ticket', found.ref, { after: req.user.id });
        res.json(req.redact(updated));
      } catch (e) { next(e); }
    });

  r.post('/:ref/state',
    validate(z.object({
      to: z.string().min(1),
      reason: z.string().optional(),
      resolution: z.string().optional(),
    })),
    // A partner may reopen its own ticket — it has Write in support — but it
    // does not resolve or close one. Those are the support desk's.
    (req, res, next) => authorize('support', req.body.to === 'reopened' ? 'update' : 'approve')(req, res, next),
    async (req, res, next) => {
      try {
        const found = await req.db.findOne('tickets', req.scoped({ ref: req.params.ref }));
        if (!found) return notYours(res);

        if (req.body.to === 'resolved' && !req.body.resolution && !found.resolution) {
          return res.status(400).json({
            error: 'A ticket is not resolved without saying what was done.',
          });
        }

        const out = move('ticket', found, req.body.to, req.user, {
          reason: req.body.reason,
          now: new Date().toISOString(),
        });
        if (!out.ok) {
          const status = out.code === 'NOT_YOURS_TO_MOVE' ? 403 : 409;
          return res.status(status).json({ error: out.reason, code: out.code });
        }

        const patch = { ...out.patch, updated_at: new Date(), updated_by: req.user.id };
        if (req.body.resolution) patch.resolution = req.body.resolution;
        if (req.body.to === 'closed') patch.closed_at = new Date();

        const updated = await req.db.update('tickets', { _id: found._id }, patch);
        await req.audit(out.audit.action, 'ticket', found.ref, {
          before: out.audit.before, after: out.audit.after, reason: req.body.reason,
        });
        res.json({
          ...req.redact(updated),
          note: req.body.to === 'closed'
            ? `Reopens within ${SETTINGS.ticket_reopen_days} days if the person is not satisfied.`
            : undefined,
        });
      } catch (e) { next(e); }
    });

  return r;
}

// ---------------------------------------------------------------------------
// M25 · Controlled documents
// ---------------------------------------------------------------------------

export function documentRoutes() {
  const r = Router();
  r.use(needsModule('M25'), withScope('documents'));

  r.get('/', authorize('quality', 'read'),
    list({ filterable: ['state', 'station', 'number'], sort: { number: 1 } }));

  r.post('/', authorize('quality', 'create'),
    validate(z.object({
      number: z.string().min(2),
      title: z.string().min(3),
      version: z.string().min(1),
      station: z.string().nullish(),
      review_date: z.coerce.date().nullish(),
    })),
    async (req, res, next) => {
      try {
        const clash = await req.db.findOne('documents', {
          number: req.body.number, version: req.body.version,
        });
        if (clash) {
          return res.status(409).json({
            error: `${req.body.number} version ${req.body.version} already exists.`,
          });
        }
        const now = new Date();
        const created = await req.db.insert('documents', {
          ...req.body,
          approved_by: null,
          training_records: [],
          state: 'draft',
          state_changed_at: now,
          state_changed_by: req.user.id,
          created_at: now,
          created_by: req.user.id,
          updated_at: now,
          updated_by: req.user.id,
        });
        await req.audit('document.create', 'document', `${created.number} v${created.version}`, {});
        res.status(201).json(req.redact(created));
      } catch (e) { next(e); }
    });

  /**
   * Issuing a document to the floor.
   *
   * Writes two rows to R11: the withdrawal of whatever was live, and the
   * issue of the new one. Both, in that order, because "we replaced it" is
   * not the same claim as "the old one was withdrawn on this date" and only
   * the second one answers an auditor.
   *
   * A superseded instruction is never on the floor again. The station scan
   * records which version was live at the time, so a tray made last month is
   * tied to the instruction that was actually in force last month.
   */
  r.post('/:number/:version/issue', authorize('quality', 'approve'),
    validate(z.object({ station: z.string().min(1).nullish() })),
    async (req, res, next) => {
      try {
        const doc = await req.db.findOne('documents', {
          number: req.params.number, version: req.params.version,
        });
        if (!doc) return notYours(res);
        if (doc.state === 'withdrawn') {
          return res.status(409).json({
            error: 'A withdrawn document is never issued again. Raise a new version.',
            code: 'WRONG_STATE',
          });
        }

        const station = req.body.station ?? doc.station;
        const now = new Date();

        // Whatever is live for this station now.
        const current = await req.db.findOne('documents', {
          number: doc.number, state: 'live',
        });

        if (current && String(current._id) !== String(doc._id)) {
          await req.db.insert('document_issues', {
            at: now,
            document_number: current.number,
            title: current.title,
            version: current.version,
            action: 'withdrawn',
            issued_to_station: current.station ?? null,
            approved_by: req.user.id,
            supersedes_version: null,
            actor_id: req.user.id,
            actor_role: req.user.role,
            actor_name: req.user.name,
            created_by: req.user.id,
            release: req.release,
          });
          await req.db.update('documents', { _id: current._id }, {
            state: 'superseded',
            state_changed_at: now,
            state_changed_by: req.user.id,
            state_reason: `superseded by version ${doc.version}`,
            updated_at: now,
            updated_by: req.user.id,
          });
        }

        await req.db.insert('document_issues', {
          at: now,
          document_number: doc.number,
          title: doc.title,
          version: doc.version,
          action: current && String(current._id) !== String(doc._id) ? 'reissued' : 'issued',
          issued_to_station: station,
          approved_by: req.user.id,
          supersedes_version: current && String(current._id) !== String(doc._id)
            ? current.version : null,
          actor_id: req.user.id,
          actor_role: req.user.role,
          actor_name: req.user.name,
          created_by: req.user.id,
          release: req.release,
        });

        const updated = await req.db.update('documents', { _id: doc._id }, {
          state: 'live',
          station,
          approved_by: req.user.id,
          state_changed_at: now,
          state_changed_by: req.user.id,
          updated_at: now,
          updated_by: req.user.id,
        });

        await req.audit('document.issue', 'document', `${doc.number} v${doc.version}`, {
          before: current?.version ?? null, after: doc.version,
        });

        res.json({
          ...req.redact(updated),
          withdrew: current && String(current._id) !== String(doc._id) ? current.version : null,
        });
      } catch (e) { next(e); }
    });

  /** Who has been trained on it. An instruction nobody has read is not a
   *  control, and the clause asks for the records. */
  r.post('/:number/:version/trained', authorize('quality', 'update'),
    validate(z.object({ user_id: z.string().min(1), on: z.coerce.date() })),
    async (req, res, next) => {
      try {
        const doc = await req.db.findOne('documents', {
          number: req.params.number, version: req.params.version,
        });
        if (!doc) return notYours(res);

        const records = [...(doc.training_records ?? []), {
          user_id: req.body.user_id, on: req.body.on, recorded_by: req.user.id,
        }];
        const updated = await req.db.update('documents', { _id: doc._id }, {
          training_records: records, updated_at: new Date(), updated_by: req.user.id,
        });
        await req.audit('document.trained', 'document', `${doc.number} v${doc.version}`, {
          after: req.body.user_id,
        });
        res.json(req.redact(updated));
      } catch (e) { next(e); }
    });

  /** What was live on a given day. The question an auditor asks, and the
   *  reason R11 exists rather than a field on the document. */
  r.get('/:number/history', authorize('quality', 'read'), async (req, res, next) => {
    try {
      const { rows } = await req.db.find(
        'document_issues', { document_number: req.params.number },
        { limit: 500, sort: { at: 1 } });
      res.json({
        number: req.params.number,
        issues: rows.map((x) => ({
          at: x.at, version: x.version, action: x.action,
          station: x.issued_to_station, approved_by: x.approved_by,
          supersedes_version: x.supersedes_version,
        })),
        answered_from: 'registers',
      });
    } catch (e) { next(e); }
  });

  return r;
}
