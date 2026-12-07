// Planning asking the treating dentist for a record it has not got.
//
// Gaurav, 07-12-2026: "in the planning team section, while they are entering
// the cases, just add a section for requesting a record from the treating
// dentist. If the orthodontist or the planning team needs any records like
// any missing OPGs or any cephalograms, they can enter it and it will be
// then shown on the treating dentist screen which records they need."
//
// Why this is a record and not a message. A planner waiting on a ceph and a
// planner who has not started look identical from every other seat in the
// business: the case sits at `in_planning` either way. So the case gets
// chased for a delay nobody caused, the planner explains it again each time,
// and the dentist — the one person who can end it — hears about it last and
// second hand. A row on the case says who is waiting for what, and the
// dentist's own screen shows it the next time they open the case.
//
// Scope. It has no scope field of its own. It hangs off the case and takes
// the case's scope, exactly as a file does, because a second copy of "whose
// is this" is a second copy that can disagree with the first. Every read and
// write here goes through the case first, so a request on somebody else's
// case is not refused — it is not found.

import { Router } from 'express';
import { z } from 'zod';

import { RECORD_WANTS, LIFECYCLES, makeRef, seqKey } from '@avm/core';
import { authorize, authorizeMove, withScope, needsModule, notYours } from '../middleware.js';
import { list, changeState } from '../handlers.js';

const validate = (schema) => (req, res, next) => {
  const r = schema.safeParse(req.body);
  if (!r.success) return next(r.error);
  req.body = r.data;
  next();
};

const newRequest = z.object({
  case_id: z.string().min(1),
  wants: z.array(z.enum(RECORD_WANTS)).min(1).max(RECORD_WANTS.length),
  note: z.string().max(1000).nullish(),
});

export function recordRequestRoutes() {
  const r = Router();

  // M11 is the planning module: raising these is planning's job, and the
  // dentist reads them on the case panel through this same router.
  r.use(needsModule('M11'), withScope('record_requests'));

  /**
   * The case is the scope.
   *
   * `?case_id=` is looked up as a case the reader may see, and only then is
   * the list filtered to it. Without this the default scope for
   * `record_requests` would be asked for a field the collection does not
   * have, and would politely answer "nothing" — the quiet failure this
   * portal keeps finding in itself.
   */
  const throughTheCase = async (req, res, next) => {
    try {
      const id = req.query.case_id ?? req.body?.case_id;
      if (!id) return next();
      const parent = await req.db.findOne('cases', req.scopedFor('cases', { _id: String(id) }));
      if (!parent) return notYours(res);
      req.theCase = parent;
      req.scoped = (filter = {}) => ({ ...filter, case_id: String(id) });
      next();
    } catch (e) { next(e); }
  };

  r.get('/', authorize('cases', 'read'), throughTheCase, list({
    filterable: ['state', 'case_id'],
    sort: { created_at: -1 },
  }));

  r.post('/',
    authorize('cases', 'update'),
    validate(newRequest),
    throughTheCase,
    async (req, res, next) => {
      try {
        // "Something else" on its own asks the dentist to guess, which is
        // the phone call this is meant to replace.
        if (req.body.wants.includes('other') && !req.body.note?.trim()) {
          return res.status(400).json({
            error: 'Say what else is needed. "Other" on its own asks the dentist to guess.',
          });
        }

        // Nothing to ask for on a case that has not been opened for
        // planning, and nothing to ask for on one that is finished. The
        // states in between are the ones where a planner is working.
        const WORKABLE = ['created', 'records_complete', 'in_planning'];
        if (!WORKABLE.includes(req.theCase.state)) {
          return res.status(409).json({
            error: 'This case is past planning. A record cannot be asked for now.',
            code: 'WRONG_STATE',
          });
        }

        const now = new Date();
        const seq = await req.db.nextSeq(seqKey('record_request', now));
        const ref = makeRef('record_request', seq, { year: now.getFullYear() });
        const row = await req.db.insert('record_requests', {
          ref,
          case_id: String(req.theCase._id),
          wants: req.body.wants,
          note: req.body.note?.trim() || null,
          state: LIFECYCLES.record_request.start,
          state_changed_at: new Date(),
          state_changed_by: req.user.id,
          asked_by: req.user.id,
          created_at: new Date(),
          created_by: req.user.id,
        });
        await req.audit('record_request.create', 'record_request', ref, {
          after: { case_ref: req.theCase.ref, wants: req.body.wants },
        });
        res.status(201).json(req.redact(row));
      } catch (e) { next(e); }
    });

  /**
   * Provided, or withdrawn.
   *
   * `authorizeMove` asks for **read** on the record's own area and lets the
   * lifecycle's `by` list decide who may make the move — which is the whole
   * point here. The dentist closes it, because they are the one who knows
   * they have uploaded the thing; planning withdraws it, which is almost
   * always because the record was there all along under a name nobody looked
   * under. Neither of them holds write in the other's half.
   */
  r.post('/:ref/state',
    authorizeMove('cases'),
    async (req, res, next) => {
      try {
        // Found by its reference alone, and then gated on its case. This is
        // the file pattern, and for the same reason: a record request holds
        // no field any seat's scope filter can narrow on, so asking the
        // store to narrow it returns nothing and reads as "no such request"
        // for the very people who raised it. The case is the scope, and the
        // case is what gets checked.
        const found = await req.db.findOne('record_requests', { ref: req.params.ref });
        if (!found) return notYours(res);
        const parent = await req.db.findOne('cases',
          req.scopedFor('cases', { _id: found.case_id }));
        if (!parent) return notYours(res);
        req.scoped = (filter = {}) => ({ ...filter, case_id: found.case_id });
        // Who closed it and when come back on the move's own patch, as
        // `state_changed_by` and `state_changed_at`. There is nothing extra
        // to write.
        return changeState({ entity: 'record_request' })(req, res, next);
      } catch (e) { next(e); }
    });

  return r;
}
