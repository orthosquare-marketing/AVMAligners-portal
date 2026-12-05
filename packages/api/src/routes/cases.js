// Cases.
//
// The first real route set, and the shape every other one copies. Eighteen
// lines of route for four endpoints, because everything that could go wrong
// is a rule and not a branch in here.
//
// Note what is absent. No role named anywhere. No state string. No `if
// (user.role === 'partner')`. No PATCH that writes state. No check that the
// partner owns this case — that is in the query, which is the only place it
// cannot be forgotten.

import { Router } from 'express';
import { z } from 'zod';

import {
  hasSoleAuthority, mayRelease, balanceOf, makeRef, seqKey, move,
  MIDLINE_INTENTS, OCCLUSAL_CLASSES, VERTICAL_INTENTS, ARCH_FORMS,
  CROSSBITE_SITES, IPR_INTENTS, ATTACHMENT_INTENTS,
} from '@avm/core';
import { authorize, authorizeMove, withScope, needsModule, notYours } from '../middleware.js';
import { list, get, create, changeState } from '../handlers.js';

const validate = (schema) => (req, res, next) => {
  const r = schema.safeParse(req.body);
  if (!r.success) return next(r.error);
  req.body = r.data;
  next();
};

const newCase = z.object({
  patient_id: z.string().min(1),
  // Taken from the dentist's own record, not from the body: a dentist works
  // through exactly one chair and one partner.
  dentist_id: z.string().optional(),
  supply_type: z.enum(['full', 'phased']),
  product: z.string().min(1),
  // The notes box, still here for what no field covers.
  prescription: z.string().nullish(),
  // The sheet. Every field optional at the door: what "enough to plan from"
  // means is the `prescription_present` guard's job, not this schema's,
  // because it is a clinical judgement and it will change.
  rx: z.object({
    chief_concern: z.string().max(500).nullish(),
    midline_upper: z.enum(MIDLINE_INTENTS).nullish(),
    midline_lower: z.enum(MIDLINE_INTENTS).nullish(),
    canine_right: z.enum(OCCLUSAL_CLASSES).nullish(),
    canine_left: z.enum(OCCLUSAL_CLASSES).nullish(),
    molar_right: z.enum(OCCLUSAL_CLASSES).nullish(),
    molar_left: z.enum(OCCLUSAL_CLASSES).nullish(),
    overbite: z.enum(VERTICAL_INTENTS).nullish(),
    overjet: z.enum(VERTICAL_INTENTS).nullish(),
    arch_form_upper: z.enum(ARCH_FORMS).nullish(),
    arch_form_lower: z.enum(ARCH_FORMS).nullish(),
    crossbite: z.array(z.enum(CROSSBITE_SITES)).max(3).optional(),
    ipr: z.enum(IPR_INTENTS).nullish(),
    attachments: z.enum(ATTACHMENT_INTENTS).nullish(),
    // FDI notation: two digits, quadrant then tooth.
    do_not_move: z.array(z.string().regex(/^[1-8][1-8]$/)).max(32).optional(),
    extractions: z.array(z.string().regex(/^[1-8][1-8]$/)).max(32).optional(),
  }).optional(),
  needed_by: z.coerce.date().nullish(),
  // Where this patient was actually seen. A visiting consultant treats at
  // several clinics, so "the dentist's clinic" does not answer it, and for a
  // medicolegal record it is worth knowing. Defaulted from the dentist's own
  // clinic below where they have one.
  place_of_treatment: z.string().max(200).optional(),
  // The dentist affirming that the details and records are theirs and
  // correct, and that the patient consented. Decided 03-12-2026: without it
  // the responsibility rests on the agreement alone; with it the record
  // shows they said so, on a date, under their own login.
  declaration: z.boolean().default(false),
});

const stateChange = z.object({
  to: z.string().min(1),
  reason: z.string().optional(),
});

const release = z.object({
  arch: z.enum(['upper', 'lower', 'both']),
  set_from: z.number().int().min(1).max(200),
  set_to: z.number().int().min(1).max(200),
});

export function caseRoutes() {
  const r = Router();

  r.use(needsModule('M10'), withScope('cases'));

  r.get('/',
    authorize('cases', 'read'),
    list({ filterable: ['state', 'supply_type'], sort: { created_at: -1 } }));

  r.get('/:ref',
    authorize('cases', 'read'),
    get());

  /**
   * Raising a case.
   *
   * The treating dentist's alone, from 03-12-2026. Everything that follows —
   * the records, the prescription, the approval — is theirs to answer for,
   * so the case starts with them. The partner keeps the account, the roster
   * and the money; it does not start treatment.
   *
   * The case still carries the partner, taken from the dentist's own record
   * rather than typed in: a dentist works through exactly one partner, and
   * asking them which one is asking them to get the billing right.
   */
  r.post('/',
    authorize('cases', 'create'),
    validate(newCase),
    async (req, res, next) => {
      try {
        const mine = hasSoleAuthority(req.user, 'case:raise');
        if (!mine.ok) return res.status(403).json({ error: mine.reason, code: mine.code });

        const chair = await req.db.findOne('dentists', { _id: req.user.dentist_id });
        if (!chair) {
          return res.status(400).json({
            error: 'This login is not attached to a dentist record, so it cannot raise a case.',
          });
        }
        if (chair.state !== 'active') {
          return res.status(409).json({
            error: 'This dentist is not active.', code: 'WRONG_STATE',
          });
        }

        // The patient this case is for has to exist, and has to be on this
        // dentist's chair. Without this the patient id was taken on trust: a
        // case could name another dentist's patient, or a patient who was
        // never created at all, and nothing downstream would notice — the
        // case would carry a reference that opens nothing, for the life of
        // the treatment.
        //
        // A patient on somebody else's chair is not this dentist's to see,
        // so the answer is the same as for any record out of scope: not
        // found. Saying "that is not yours" would confirm it exists.
        const patient = await req.db.findOne('patients', { _id: req.body.patient_id });
        if (!patient || String(patient.dentist_id) !== String(chair._id)) {
          return notYours(res);
        }
        if (patient.erased_at) {
          return res.status(409).json({
            error: 'This patient record has been erased. No new case can be raised on it.',
            code: 'WRONG_STATE',
          });
        }

        if (!req.body.declaration) {
          return res.status(400).json({
            error: 'Confirm the patient details and records are correct and the patient has consented.',
          });
        }
        // The affirmation is kept, not the tick: who said it and when. The
        // time is the portal's own, like every other declaration in here.
        const declared = {
          declared_by: req.user.id,
          declared_at: new Date(),
          place_of_treatment: req.body.place_of_treatment?.trim() || chair.clinic || null,
        };
        delete req.body.declaration;
        delete req.body.place_of_treatment;

        return create({
          entity: 'case',
          refKind: 'case',
          scopeField: null,
          fixed: { dentist_id: String(chair._id), partner_id: chair.partner_id, ...declared },
        })(req, res, next);
      } catch (e) { next(e); }
    });

  /**
   * Releasing sets for production — the channel partner's gate.
   *
   * Decided 05-12-2026. There are two permissions before a tray is made, and
   * they answer different questions. The treating dentist seals the plan:
   * this treatment is right for this patient. The channel partner releases
   * sets: these are paid for, make them. Neither can stand in for the other.
   * A dentist cannot commit somebody else's money, and a partner has no
   * business approving a treatment plan.
   *
   * Why a route of its own and not a state move. A partner releases twenty
   * sets of a forty-set plan and the rest two months later, so this happens
   * more than once on a case — and a state can only be entered once. What
   * the release leaves behind is a row in R13 naming the arch and the sets,
   * which is also the debit against the block of aligners they bought. One
   * fact, written once: a flag on the case plus a debit in the ledger would
   * be two, and the day they disagreed the factory would be making trays
   * nobody had paid for.
   *
   * Authorised on cases, where the partner holds Write. The ledger row it
   * writes is in the money area, which the partner only reads — the same
   * shape as the Razorpay webhook writing a receipt. The partner is not
   * keying a figure into their own account; they are doing a thing on a case
   * that has a consequence in the ledger, and the route is what knows that.
   */
  r.post('/:ref/release',
    authorize('cases', 'update'),
    validate(release),
    async (req, res, next) => {
      try {
        const found = await req.db.findOne('cases', req.scoped({ ref: req.params.ref }));
        if (!found) return notYours(res);

        // Released and in_production are here because a release happens more
        // than once on a case: twenty sets of a forty-set plan now and the
        // rest two months later, by which time the floor has already started.
        const RELEASABLE = ['approved', 'released', 'in_production'];
        if (!RELEASABLE.includes(found.state)) {
          return res.status(409).json({
            code: 'WRONG_STATE',
            error: 'Sets are released once the treating dentist has approved the plan.',
          });
        }

        // The approved plan, which says how many sets each arch actually has.
        const plan = await req.db.findOne('plans', req.scopedFor('plans', {
          case_id: String(found._id), state: 'approved',
        }));

        const { rows } = await req.db.find('aligner_credits', req.scopedFor('aligner_credits', {
          partner_id: String(found.partner_id),
        }), { limit: 5000 });

        // One call, four checks, in the order a person would make them: does
        // the range make sense, does the plan have those sets, have they gone
        // already, is there enough in the block. The route decides none of
        // it — it fetched what the rules needed and writes what they allowed.
        const ok = mayRelease({ plan, rows, release: req.body });
        if (!ok.ok) return res.status(409).json({ code: ok.code, error: ok.reason });

        const now = new Date();
        const seq = await req.db.nextSeq(seqKey('aligner_credit', now));
        const creditRef = makeRef('aligner_credit', seq, { date: now });

        const row = await req.db.insert('aligner_credits', {
          at: now,
          credit_ref: creditRef,
          partner_id: String(found.partner_id),
          kind: 'consumed',
          aligners: ok.aligners,
          rate_paise: null,
          invoice_ref: null,
          case_ref: found.ref,
          arch: req.body.arch,
          set_from: req.body.set_from,
          set_to: req.body.set_to,
          reason: null,
          actor_id: req.user.id,
          actor_role: req.user.role,
          actor_name: req.user.name,
          created_by: req.user.id,
          release: req.release,
        });

        await req.audit('case.sets_released', 'case', found.ref, {
          after: {
            credit_ref: creditRef,
            arch: req.body.arch,
            set_from: req.body.set_from,
            set_to: req.body.set_to,
            aligners: ok.aligners,
          },
        });

        // The stage catches up to the fact. The row above is what happened;
        // this is the label a person chasing the case reads, and it is set
        // from the row rather than beside it — if this update fails, the
        // debit still stands and the move succeeds on the next attempt,
        // because `partner_released` reads the rows and the overlap rule
        // stops the same sets being charged twice.
        //
        // Deliberately not a second way to change state: the move is the
        // lifecycle's, decided by `move()` like every other, and this route
        // only asks for it.
        let moved = found;
        if (found.state === 'approved') {
          const step = move('case', found, 'released', req.user, {
            now: new Date().toISOString(),
            plan,
            credit_rows: [...rows, row],
          });
          if (step.ok) {
            moved = await req.db.update('cases', { _id: found._id }, {
              ...step.patch, updated_at: now, updated_by: req.user.id,
            });
            await req.audit(step.audit.action, step.audit.entity, step.audit.id, {
              before: step.audit.before, after: step.audit.after,
            });
          }
        }

        // The balance after, counted from the rows including the one just
        // written, so the screen shows what is left without asking again.
        const left = balanceOf([...rows, row]).balance;
        res.status(201).json({
          row: req.redact(row),
          aligners: ok.aligners,
          balance: left,
          state: moved.state,
        });
      } catch (e) { next(e); }
    });

  // The only way a case changes state. The context function fetches what the
  // guards need — the plan, whether quality has passed, and what the partner
  // has released — because the guards are pure and the route is the thing
  // that knows how to look.
  r.post('/:ref/state',
    authorizeMove('cases'),
    validate(stateChange),
    changeState({
      entity: 'case',
      context: async (req, found) => ({
        plan: found.plan_id
          ? await req.db.findOne('plans', { _id: found.plan_id })
          : null,
        quality_results: found._id
          ? (await req.db.find('quality_results', { case_id: found._id }, { limit: 500 })).rows
          : [],
        // Counted from the files that are actually there. A case cannot say
        // it has its records while the drawer is empty.
        record_count: found._id
          ? (await req.db.find('files', {
            case_id: String(found._id),
            kind: { $in: ['record', 'scan', 'video'] },
            state: { $ne: 'expired' },
          }, { limit: 200 })).rows.length
          : 0,
        // What the channel partner has released against this case. The guard
        // reads these rather than a flag, so a release and its debit are one
        // fact rather than two that can disagree.
        credit_rows: found.partner_id
          ? (await req.db.find('aligner_credits', {
            partner_id: String(found.partner_id), case_ref: found.ref,
          }, { limit: 500 })).rows
          : [],
      }),
    }));

  return r;
}
