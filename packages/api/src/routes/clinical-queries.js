// The planner asking the treating dentist a question, mid-plan.
//
// Gaurav, 08-12-2026, asking whether the planner has any way to raise a
// point about IPR with the dentist. Today the planner can ask for a missing
// file, and the dentist can approve a whole plan or send it back. There is
// nothing in between.
//
// So a small doubt — "is IPR on the lower anteriors acceptable here?" — has
// two bad answers. Guess, and find out at the approval, when the cost of
// being wrong is a sealed plan and a week. Or build the whole thing and let
// it come back, which spends a round of planning to ask one question.
//
// Why this is a record and not a message. The same reason the record request
// beside it is: a planner waiting on an answer and a planner who has not
// started look identical from every other seat — the case sits at
// `in_planning` either way. And a year later, when a remake is disputed and
// the question is whether the dentist agreed to the IPR, the answer has to
// be somewhere that is not somebody's memory of a phone call.
//
// It is deliberately not a record request wearing a different hat. That
// names files from a closed list, because the point of the list is that a
// dentist can read it at a glance and send a nurse for them. This is a
// sentence and an answer, and neither end of it fits a list.
//
// The case does not stop while they talk. It stays in planning and stays
// the planner's turn: the question is part of planning, not a suspension of
// it. A state that paused the case would quietly stop the waiting-time
// figures meaning anything, and those figures are what the morning digest
// is built on.
//
// Scope. No scope field of its own worth narrowing on. It hangs off the
// case and takes the case's scope, exactly as a file and a record request
// do, because a second copy of "whose is this" is a second copy that can
// disagree with the first.

import { Router } from 'express';
import { z } from 'zod';

import { LIFECYCLES, makeRef, seqKey, FDI_TEETH } from '@avm/core';
import { authorize, authorizeMove, withScope, needsModule, notYours } from '../middleware.js';
import { list, changeState } from '../handlers.js';

const validate = (schema) => (req, res, next) => {
  const r = schema.safeParse(req.body);
  if (!r.success) return next(r.error);
  req.body = r.data;
  next();
};

const newQuery = z.object({
  case_id: z.string().min(1),
  // Long enough to be a question. A planner who types "IPR?" has asked the
  // dentist to guess what about it, which is the phone call this replaces.
  question: z.string().min(10).max(2000),
  // Which plan it is about, where there is one. A question raised before any
  // plan exists is still a legitimate question about the case.
  plan_id: z.string().min(1).nullish(),
  // The teeth the question is about, tapped on the chart. Optional: plenty
  // of real questions are about the whole case, and demanding a tooth would
  // have the planner picking one to get past the screen.
  teeth: z.array(z.enum(FDI_TEETH)).max(FDI_TEETH.length).default([]),
});

export function clinicalQueryRoutes() {
  const r = Router();

  // M11 is the planning module: raising these is planning's job, and the
  // dentist answers them on the case panel through this same router.
  r.use(needsModule('M11'), withScope('clinical_queries'));

  /**
   * The case is the scope.
   *
   * `?case_id=` is looked up as a case the reader may see, and only then is
   * the list filtered to it. Without this the default scope would be asked
   * for a field the collection does not have, and would politely answer
   * "nothing" — the quiet failure this portal keeps finding in itself, and
   * which record requests were shipped with before it was caught.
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
    validate(newQuery),
    throughTheCase,
    async (req, res, next) => {
      try {
        // Nothing to ask about on a case nobody has opened for planning, and
        // nothing to ask about on one that is finished. The states in
        // between are the ones where a planner is working.
        const WORKABLE = ['created', 'records_complete', 'in_planning'];
        if (!WORKABLE.includes(req.theCase.state)) {
          return res.status(409).json({
            error: 'This case is past planning. Raise what has changed on the case itself.',
            code: 'WRONG_STATE',
          });
        }

        // One open question at a time, on purpose.
        //
        // Two unanswered questions on a case give the dentist a queue to
        // work through and the planner two half-answers to plan from, and
        // the thing this was built to avoid — a round trip that costs a week
        // — comes back as two. Ask one, get an answer, ask the next.
        const { rows: already } = await req.db.find('clinical_queries', {
          case_id: String(req.theCase._id), state: 'open',
        }, { limit: 5 });
        if (already?.length) {
          return res.status(409).json({
            error: `${already[0].ref} is already waiting on the dentist. `
              + 'Ask one question at a time, so the answers can be planned from.',
            code: 'ALREADY_ASKED',
          });
        }

        const now = new Date();
        const seq = await req.db.nextSeq(seqKey('clinical_query', now));
        const ref = makeRef('clinical_query', seq, { year: now.getFullYear() });
        const row = await req.db.insert('clinical_queries', {
          ref,
          case_id: String(req.theCase._id),
          // Copied from the case, like the plan does, so a dentist's own
          // scope can reach it without the filter having to read through to
          // the case to find out whose chair this is.
          dentist_id: req.theCase.dentist_id ? String(req.theCase.dentist_id) : null,
          partner_id: req.theCase.partner_id ? String(req.theCase.partner_id) : null,
          question: req.body.question.trim(),
          teeth: [...new Set(req.body.teeth ?? [])],
          answer: null,
          plan_id: req.body.plan_id ? String(req.body.plan_id) : null,
          state: LIFECYCLES.clinical_query.start,
          state_changed_at: now,
          state_changed_by: req.user.id,
          asked_by: req.user.id,
          created_at: now,
          created_by: req.user.id,
        });
        await req.audit('clinical_query.create', 'clinical_query', ref, {
          after: { case_ref: req.theCase.ref },
        });
        res.status(201).json(req.redact(row));
      } catch (e) { next(e); }
    });

  /**
   * Answered, or withdrawn.
   *
   * `authorizeMove` asks for **read** on the record's own area and lets the
   * lifecycle's `by` list decide who may make the move. The dentist answers,
   * because it is their clinical call and nobody may make it for them;
   * planning withdraws, which is usually because the answer turned up in the
   * records while they waited.
   *
   * The answer is written here rather than by the state handler, because it
   * is the substance of the move and not a reason for it. The guard refuses
   * a move to `answered` without one, so the two cannot come apart.
   */
  r.post('/:ref/state',
    authorizeMove('cases'),
    async (req, res, next) => {
      try {
        // Found by its reference alone, then gated on its case. The file
        // pattern, and for the same reason: asking the store to narrow a
        // collection on a field no seat's filter matches returns nothing and
        // reads as "no such question" to the very people who raised it.
        const found = await req.db.findOne('clinical_queries', { ref: req.params.ref });
        if (!found) return notYours(res);
        const parent = await req.db.findOne('cases',
          req.scopedFor('cases', { _id: found.case_id }));
        if (!parent) return notYours(res);
        req.scoped = (filter = {}) => ({ ...filter, case_id: found.case_id });

        const said = String(req.body?.answer ?? '').trim();
        return changeState({
          entity: 'clinical_query',
          // The guard reads nothing but `ctx`, so the answer is handed over
          // here rather than left in the body for it to find.
          context: () => ({ answer: said }),
          // Written on the record once the move is allowed, never before.
          // The guard is the authority on whether this is an answer; what it
          // cannot do is save it, and the answer is the substance of the
          // move rather than a reason for it. A year later, when a remake is
          // disputed, this field is the evidence of what was agreed.
          extra: () => (said ? { answer: said } : {}),
        })(req, res, next);
      } catch (e) { next(e); }
    });

  return r;
}
