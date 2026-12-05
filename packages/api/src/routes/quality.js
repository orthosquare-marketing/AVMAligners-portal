// Quality check, non-conformance, and the traceability query.
//
// Quality Check passes or rejects every set and nobody else may — not the
// production head, not Admin, not Super Admin. That is the one place in this
// portal where seniority buys nothing, and it is deliberate: an inspector who
// can be overruled is not an inspector.
//
// The traceability query at the bottom is what the whole chain has been built
// for. "Which cases used LOT-2611-B" has to be one query and a few seconds,
// not an afternoon, because the day it is asked is the day something has gone
// wrong and the answer decides how many partners have to be telephoned.

import { Router } from 'express';
import { z } from 'zod';

import { move, makeRef, hasSoleAuthority , seqKey } from '@avm/core';
import { authorize, authorizeMove, withScope, needsModule, notYours } from '../middleware.js';
import { list, create } from '../handlers.js';

const validate = (schema) => (req, res, next) => {
  const r = schema.safeParse(req.body);
  if (!r.success) return next(r.error);
  req.body = r.data;
  next();
};

// ---------------------------------------------------------------------------
// M16 · Quality check
// ---------------------------------------------------------------------------

export function qualityRoutes() {
  const r = Router();
  r.use(needsModule('M16'), withScope('quality_results'));

  r.get('/', authorize('quality', 'read'),
    list({ filterable: ['result', 'batch_id', 'set_id'], sort: { at: -1 } }));

  /**
   * A result. Written to R04 and never changed.
   *
   * A reject needs a defect named. "It was wrong" closes nothing and teaches
   * nobody anything; a defect with a count is what a corrective action is
   * eventually built from.
   */
  r.post('/', authorize('quality', 'approve'),
    validate(z.object({
      set_id: z.string().min(1),
      batch_id: z.string().min(1),
      result: z.enum(['pass', 'reject', 'rework']),
      defect: z.string().nullish(),
      reason: z.string().nullish(),
    })),
    async (req, res, next) => {
      try {
        // Full access to the quality area is not the same as the authority to
        // judge a set. Super Admin has the first and not the second.
        const sole = hasSoleAuthority(req.user, 'quality:judge');
        if (!sole.ok) return res.status(403).json({ error: sole.reason, code: sole.code });

        if (req.body.result !== 'pass' && !req.body.defect) {
          return res.status(400).json({
            error: 'A set is not rejected without naming the defect.',
          });
        }

        const batch = await req.db.findOne('batches', { _id: req.body.batch_id });
        if (!batch) return res.status(400).json({ error: 'No such batch.' });

        // The tray being judged has to exist, and has to be on the order
        // this batch is working. A result is permanent evidence: a pass
        // recorded against a set nobody can find is worse than no result.
        const tray = await req.db.findOne('sets', {
          $or: [{ _id: req.body.set_id }, { ref: req.body.set_id }],
        });
        if (!tray) return res.status(400).json({ error: 'No such set.' });
        if (String(tray.print_order_id) !== String(batch.print_order_id)) {
          return res.status(409).json({
            error: `Set ${tray.ref} belongs to a different print order.`,
            code: 'GUARD',
          });
        }

        const written = await req.db.insert('quality_results', {
          at: new Date(),
          set_id: String(tray._id),
          set_ref: tray.ref,
          result: req.body.result,
          defect: req.body.defect ?? null,
          reason: req.body.reason ?? null,
          batch_id: String(batch._id),
          case_id: batch.case_id ?? null,
          lot_ids: batch.lot_ids ?? [],
          set_ids: [String(tray._id)],
          actor_id: req.user.id,
          actor_role: req.user.role,
          actor_name: req.user.name,
          created_by: req.user.id,
          release: req.release,
        });

        // The tray's own state follows its result. A pass makes it checked;
        // a reject makes it rejected, with the defect named, and a remake
        // brings this same set round again rather than inventing a new one.
        await req.db.update('sets', { _id: tray._id }, {
          state: req.body.result === 'pass' ? 'checked' : 'rejected',
          rejected_reason: req.body.result === 'pass' ? null : (req.body.defect ?? null),
          state_changed_at: new Date(),
          state_changed_by: req.user.id,
          updated_at: new Date(),
          updated_by: req.user.id,
        });

        // A reject bumps the batch's count. The count is a convenience on the
        // batch; the register is the record, and the two are rebuilt from the
        // register if they ever disagree.
        if (req.body.result === 'reject') {
          await req.db.update('batches', { _id: batch._id }, {
            reject_count: (batch.reject_count ?? 0) + 1,
            updated_at: new Date(),
            updated_by: req.user.id,
          });
        }

        await req.audit('quality.result', 'set', req.body.set_id, { after: req.body.result });
        res.status(201).json(req.redact(written));
      } catch (e) { next(e); }
    });

  return r;
}

// ---------------------------------------------------------------------------
// M17 · Non-conformance
// ---------------------------------------------------------------------------

/**
 * The owner's name, written onto the record beside their id.
 *
 * Quality raises these and quality cannot read the user list — its work has
 * no business there. Without the name on the record the screen would have
 * only an id to show, and an id is not information to the person reading it.
 */
async function ownerName(req, ownerId) {
  if (!ownerId) return null;
  const person = await req.db.findOne('users', { _id: ownerId });
  return person?.name ?? null;
}

export function nonConformanceRoutes() {
  const r = Router();
  r.use(needsModule('M17'), withScope('nonconformances'));

  r.get('/', authorize('quality', 'read'),
    list({ filterable: ['state', 'owner_id'], sort: { due_date: 1 } }));

  r.post('/', authorize('quality', 'create'),
    validate(z.object({
      what_happened: z.string().min(10),
      batch_id: z.string().nullish(),
      case_id: z.string().nullish(),
      lot_ids: z.array(z.string()).default([]),
      owner_id: z.string().nullish(),
      due_date: z.coerce.date().nullish(),
    })),
    async (req, res, next) => {
      const seq = await req.db.nextSeq(seqKey('nonconformance'));
      req.body.ref = makeRef('nonconformance', seq, { year: new Date().getFullYear() });
      req.body.evidence = [];
      req.body.owner_name = await ownerName(req, req.body.owner_id);
      return create({ entity: 'nonconformance', refKind: null, scopeField: null })(req, res, next);
    });

  r.post('/:ref', authorize('quality', 'update'),
    validate(z.object({
      containment: z.string().nullish(),
      cause: z.string().nullish(),
      action: z.string().nullish(),
      owner_id: z.string().nullish(),
      due_date: z.coerce.date().nullish(),
      evidence: z.array(z.string()).nullish(),
    })),
    async (req, res, next) => {
      try {
        const found = await req.db.findOne('nonconformances', req.scoped({ ref: req.params.ref }));
        if (!found) return notYours(res);
        if (found.state === 'closed') {
          return res.status(409).json({
            error: 'This non-conformance is closed. Open a new one rather than reworking it.',
            code: 'WRONG_STATE',
          });
        }
        const patch = { ...req.body, updated_at: new Date(), updated_by: req.user.id };
        if ('owner_id' in req.body) patch.owner_name = await ownerName(req, req.body.owner_id);

        const updated = await req.db.update('nonconformances', { _id: found._id }, patch);
        await req.audit('nonconformance.update', 'nonconformance', found.ref, {});
        res.json(req.redact(updated));
      } catch (e) { next(e); }
    });

  // Setting the corrective action is the production head's — they own the
  // machines and the schedule, and they are the one who can actually change
  // anything. Quality opens it, contains it, checks the fix and closes it.
  // Two desks, one record, and the access matrix already says which is which.
  // The same rule as a batch: a non-conformance is contained and checked by
  // quality and its action is set by production, and the lifecycle says which
  // is which. The route asks for the write in either book.
  r.post('/:ref/state',
    authorizeMove('quality'),
    validate(z.object({ to: z.string().min(1), reason: z.string().optional() })),
    async (req, res, next) => {
      try {
        const found = await req.db.findOne('nonconformances', req.scoped({ ref: req.params.ref }));
        if (!found) return notYours(res);

        const out = move('nonconformance', found, req.body.to, req.user, {
          reason: req.body.reason,
        });
        if (!out.ok) {
          const status = out.code === 'NOT_YOURS_TO_MOVE' ? 403 : 409;
          return res.status(status).json({ error: out.reason, code: out.code });
        }

        const updated = await req.db.update('nonconformances', { _id: found._id }, {
          ...out.patch, updated_at: new Date(), updated_by: req.user.id,
        });
        await req.audit(out.audit.action, 'nonconformance', found.ref, {
          before: out.audit.before, after: out.audit.after,
        });
        res.json(req.redact(updated));
      } catch (e) { next(e); }
    });

  return r;
}

// ---------------------------------------------------------------------------
// The traceability query
// ---------------------------------------------------------------------------

/**
 * GET /api/trace/lot/:ref  —  which cases used this lot
 * GET /api/trace/case/:ref —  what went into this case
 *
 * Both are answered from the registers rather than from the operational
 * records, because the registers cannot have been altered. A trace built from
 * records that somebody could have edited is a trace that proves nothing.
 *
 * This is the clause ISO 13485 7.5.9 asks for, and it is the question whose
 * answer decides how many partners have to be telephoned on a bad day.
 */
export function traceRoutes() {
  const r = Router();

  r.get('/lot/:ref', authorize('quality', 'read'), async (req, res, next) => {
    try {
      const lot = await req.db.findOne('material_lots', { ref: req.params.ref.toUpperCase() });
      if (!lot) return res.status(404).json({ error: 'No such lot.' });

      // R05 says where the lot went. Everything else follows from the batches.
      const { rows: issues } = await req.db.find(
        'material_issues', { lot_id: String(lot._id) }, { limit: 1000 });

      const batchIds = [...new Set(issues.map((i) => i.issued_to_batch))];
      const batches = [];
      for (const id of batchIds) {
        const b = await req.db.findOne('batches', { _id: id });
        if (b) batches.push(b);
      }

      const caseIds = [...new Set(batches.map((b) => b.case_id).filter(Boolean))];
      const cases = [];
      for (const id of caseIds) {
        const c = await req.db.findOne('cases', { _id: id });
        if (c) cases.push({ ref: c.ref, partner_id: c.partner_id, state: c.state });
      }

      const { rows: scans } = await req.db.find(
        'station_scans', { lot_ids: String(lot._id) }, { limit: 1000 });

      res.json({
        lot: { ref: lot.ref, item: lot.item, supplier: lot.supplier, state: lot.state },
        issued: issues.length,
        batches: batches.map((b) => ({ ref: b.ref, state: b.state, machine_id: b.machine_id })),
        sets: [...new Set(scans.map((s) => s.set_id))],
        cases,
        partners: [...new Set(cases.map((c) => c.partner_id))],
        answered_from: 'registers',
      });
    } catch (e) { next(e); }
  });

  r.get('/case/:ref', authorize('quality', 'read'), async (req, res, next) => {
    try {
      const theCase = await req.db.findOne('cases', { ref: req.params.ref.toUpperCase() });
      if (!theCase) return res.status(404).json({ error: 'No such case.' });

      const id = String(theCase._id);
      const [issues, scans, results, approvals] = await Promise.all([
        req.db.find('material_issues', { case_id: id }, { limit: 1000 }),
        req.db.find('station_scans', { case_id: id }, { limit: 1000 }),
        req.db.find('quality_results', { case_id: id }, { limit: 1000 }),
        req.db.find('approvals', { case_ref: theCase.ref }, { limit: 50 }),
      ]);

      res.json({
        case: { ref: theCase.ref, state: theCase.state, partner_id: theCase.partner_id },
        approvals: approvals.rows.map((a) => ({
          at: a.at,
          approver_name: a.approver_name,
          approver_registration: a.approver_registration,
          upper_count: a.upper_count,
          lower_count: a.lower_count,
          fingerprint: a.payload_fingerprint,
        })),
        lots: [...new Set(issues.rows.map((i) => i.lot_ref))],
        machines: [...new Set(scans.rows.map((s) => s.machine_id))],
        stations: [...new Set(scans.rows.map((s) => s.station))],
        instructions: [...new Set(scans.rows
          .filter((s) => s.work_instruction)
          .map((s) => `${s.work_instruction} v${s.work_instruction_version}`))],
        releases: [...new Set(scans.rows.map((s) => s.release))],
        scans: scans.rows.length,
        quality: {
          passed: results.rows.filter((q) => q.result === 'pass').length,
          rejected: results.rows.filter((q) => q.result === 'reject').length,
          rework: results.rows.filter((q) => q.result === 'rework').length,
        },
        answered_from: 'registers',
      });
    } catch (e) { next(e); }
  });

  return r;
}
