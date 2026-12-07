// Set generation: an approved plan turned into printable stage files, and
// handed to the floor.
//
// Gaurav, 07-12-2026: "in the planner section we need to add one page called
// the set generation. Once the plan is approved by the treating dentist the
// notification will be received by the planner that the plan is approved...
// then it will be sent for set generation. In set generation they will be
// preparing the sets as per the plan, that is the number of upper arches and
// the lower arches required for that particular treatment, and we will
// upload that as a folder or a zip file... then send for printing, and the
// production team will get the notification that particular case has sent
// for the printing. And after receiving file from the production, they
// should mention that they have received the file."
//
// Three states, because there are three facts, and the middle one is the one
// the portal could not previously hold: the files have been sent and the
// floor has not said they have them. That gap is where a case goes quiet —
// the planner believes it is with production, production has not looked, and
// neither of them is wrong. `received` is the floor saying so, which is why
// it is their move and not a timer.
//
// Deliberately not the print order. A print order is scheduling and material
// on the floor; this is a file handover and it happens before the partner has
// released anything. Folding the two together would make the handover wait
// on the money.

import { Router } from 'express';
import { z } from 'zod';

import { makeRef, seqKey, LIFECYCLES } from '@avm/core';
import { authorize, authorizeMove, withScope, needsModule, notYours } from '../middleware.js';
import { list, changeState } from '../handlers.js';

const validate = (schema) => (req, res, next) => {
  const r = schema.safeParse(req.body);
  if (!r.success) return next(r.error);
  req.body = r.data;
  next();
};

const opening = z.object({
  plan_id: z.string().min(1),
  upper_count: z.number().int().min(0).max(120).nullish(),
  lower_count: z.number().int().min(0).max(120).nullish(),
  note: z.string().max(1000).nullish(),
});

export function setGenerationRoutes() {
  const r = Router();

  // M11, the planning module. The floor reads and closes these from its own
  // screens, which is why production's roles appear in the lifecycle's `by`
  // list and not in a second module guard: the record is planning's, the
  // move out of `sent_for_printing` is production's.
  r.use(needsModule('M11'), withScope('set_generations'));

  r.get('/', authorize('cases', 'read'), list({
    filterable: ['state', 'case_id', 'plan_id'],
    sort: { created_at: -1 },
  }));

  /**
   * Opening the generation on an approved plan.
   *
   * Approved, and nothing else. A planner generating sets from a plan the
   * dentist has not sealed is the one thing the whole approval exists to
   * prevent, and it is checked here as well as at the print order and the
   * batch — a single check is a single thing to forget.
   */
  r.post('/',
    authorize('cases', 'update'),
    validate(opening),
    async (req, res, next) => {
      try {
        const plan = await req.db.findOne('plans',
          req.scopedFor('plans', { _id: String(req.body.plan_id) }));
        if (!plan) return notYours(res);

        if (plan.state !== 'approved') {
          return res.status(409).json({
            error: 'Sets are generated from an approved plan. '
              + 'This plan has not been sealed by the treating dentist.',
            code: 'WRONG_STATE',
          });
        }

        // One open generation per plan. A second one is two people generating
        // the same sets, and two zips on the floor with no way to tell which
        // the trays came off.
        const { rows: already } = await req.db.find('set_generations', {
          plan_id: String(plan._id),
          state: { $in: ['generating', 'sent_for_printing'] },
        }, { limit: 1 });
        if (already.length) {
          return res.status(409).json({
            error: `Set generation ${already[0].ref} is already open on this plan.`,
            code: 'ALREADY_OPEN',
          });
        }

        const now = new Date();
        const seq = await req.db.nextSeq(seqKey('set_generation', now));
        const row = await req.db.insert('set_generations', {
          ref: makeRef('set_generation', seq, { year: now.getFullYear() }),
          case_id: String(plan.case_id),
          plan_id: String(plan._id),
          case_ref: plan.case_ref ?? null,
          // From the plan unless the planner says otherwise. The counts the
          // dentist sealed are the counts to make, and retyping them is a
          // chance to get them wrong.
          upper_count: req.body.upper_count ?? plan.upper_count ?? null,
          lower_count: req.body.lower_count ?? plan.lower_count ?? null,
          note: req.body.note?.trim() || null,
          state: LIFECYCLES.set_generation.start,
          state_changed_at: now,
          state_changed_by: req.user.id,
          opened_by: req.user.id,
          created_at: now,
          created_by: req.user.id,
        });
        await req.audit('set_generation.create', 'set_generation', row.ref, {
          after: { case_ref: plan.case_ref, plan_id: String(plan._id) },
        });
        res.status(201).json(req.redact(row));
      } catch (e) { next(e); }
    });

  /**
   * Sent for printing, received, or cancelled.
   *
   * `authorizeMove` asks for read on the record's own area and lets the
   * lifecycle decide who may move it, which is what lets the floor close a
   * record planning owns without giving the floor write in cases.
   *
   * The guard needs the number of set files on the plan, so the route
   * fetches it — counted from the files that exist, never from a list the
   * record keeps, which is the rule everywhere else in this portal.
   */
  r.post('/:ref/state',
    authorizeMove('cases'),
    async (req, res, next) => {
      try {
        // Found by reference and gated on its plan, the file pattern: this
        // record holds no field any seat's scope filter can narrow on, so
        // asking the store to narrow it returns nothing for the very people
        // who opened it.
        const found = await req.db.findOne('set_generations', { ref: req.params.ref });
        if (!found) return notYours(res);
        const plan = await req.db.findOne('plans',
          req.scopedFor('plans', { _id: found.plan_id }));
        if (!plan) return notYours(res);

        req.scoped = (filter = {}) => ({ ...filter, plan_id: found.plan_id });
        return changeState({
          entity: 'set_generation',
          context: async (rq) => {
            const { total } = await rq.db.find('files', {
              plan_id: found.plan_id, kind: 'set_files', state: { $ne: 'expired' },
            }, { limit: 1 });
            return { setFiles: total ?? 0, plan };
          },
        })(req, res, next);
      } catch (e) { next(e); }
    });

  return r;
}
