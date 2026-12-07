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
  timelineOf, standingOf,
  MIDLINE_INTENTS, OCCLUSAL_CLASSES, VERTICAL_INTENTS, ARCH_FORMS,
  CROSSBITE_SITES, IPR_INTENTS, ATTACHMENT_INTENTS,
  ARCHES_TREATED, TREATMENT_GOALS, CROWDING_PLANS, PASSIVE_ARCHES,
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
    // The three Dr. Kanchan asked for, 07-12-2026. The expected count is the
    // one clinical number a planner cannot read off a photograph: what the
    // patient has already been quoted.
    aligners_expected: z.number().int().min(1).max(200).nullish(),
    case_paper_no: z.string().max(60).nullish(),
    additional_instructions: z.string().max(2000).nullish(),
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
    // The five of 08-12-2026, checked against what the major systems ask.
    arches: z.enum(ARCHES_TREATED).nullish(),
    goal: z.enum(TREATMENT_GOALS).nullish(),
    crowding_plan: z.enum(CROWDING_PLANS).nullish(),
    passive_arch: z.enum(PASSIVE_ARCHES).nullish(),
    pontics: z.array(z.string().regex(/^[1-8][1-8]$/)).max(32).optional(),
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

/**
 * The plan that counts for this case.
 *
 * The sealed one where there is one, otherwise the newest version. A case
 * goes through refinements, so "its plan" is not simply "a plan with this
 * case id" — and an approved version 1 outranks a draft version 2, because
 * what production may be released against is what a dentist sealed.
 */
async function latestPlan(req, caseId) {
  const { rows } = await req.db.find('plans', { case_id: String(caseId) },
    { sort: { version: -1 }, limit: 20 });
  return rows.find((p) => p.state === 'approved') ?? rows[0] ?? null;
}

/**
 * What a case has drawn from the block, counted from the register.
 *
 * A case has no price, and that is not an omission. Gaurav set out on
 * 06-12-2026 what is actually sold: one aligner, one arch, ₹700 + GST,
 * bought by the hundred. The partner pays for a block and the case draws it
 * down — so the money is on the block's invoice and a figure on the case
 * would be a second, softer copy of it, which is the thing CLAUDE.md says
 * not to keep.
 *
 * What a case does have is a count: how many aligners have gone out for it.
 * That is the figure a partner is actually watching, because it is their
 * block being spent, and it is countable from R13 — the same rows the
 * balance is read from, so the two can never disagree.
 *
 * The model's `cost_paise` was removed in the same pass. It was declared
 * and nothing ever wrote it, so every reader saw a dash, Accounts included:
 * an unwritten field masks exactly as neatly as a withheld one.
 *
 * Scoped, through `req.scopedFor`, and pinned to the references of cases
 * that have already been through `req.scoped` — so it can name no case the
 * reader may not read.
 */
async function withAligners(req, rows) {
  const refs = rows.map((c) => c.ref).filter(Boolean);
  if (!refs.length) return;

  const { rows: spent } = await req.db.find(
    'aligner_credits',
    req.scopedFor('aligner_credits', { case_ref: { $in: refs }, kind: 'consumed' }),
    { limit: 4000 },
  );

  const used = new Map();
  for (const row of spent) {
    const key = String(row.case_ref);
    used.set(key, (used.get(key) ?? 0) + (row.aligners ?? 0));
  }

  // Zero, not null: nothing has been released for this case yet is a real
  // and useful answer, unlike a cost that was never written.
  for (const c of rows) c.aligners_used = used.get(String(c.ref)) ?? 0;
}

export function caseRoutes() {
  const r = Router();

  r.use(needsModule('M10'), withScope('cases'));

  r.get('/',
    authorize('cases', 'read'),
    list({
      filterable: ['state', 'supply_type'],
      with: ['patient', 'dentist'],
      byRef: {
        patient: { from: 'patients', key: 'patient_id' },
        dentist: { from: 'dentists', key: 'dentist_id' },
        partner: { from: 'partners', key: 'partner_id' },
      },
      sort: { created_at: -1 },
      enrich: withAligners,
    }));

  r.get('/:ref',
    authorize('cases', 'read'),
    get({
      enrich: withAligners,
      // The same three the list hangs on a row. Whoever opens a case is
      // reading about a person, and a panel headed by a code is a panel
      // nobody can check they are in the right place on.
      with: ['patient', 'dentist', 'partner'],
      byRef: {
        patient: { from: 'patients', key: 'patient_id' },
        dentist: { from: 'dentists', key: 'dentist_id' },
        partner: { from: 'partners', key: 'partner_id' },
      },
    }));

  /**
   * The history of this case, as the treating dentist reads it.
   *
   * Scoped 06-12-2026. Assembled here and kept nowhere: the case holds only
   * where it is now, and every move it made, every record uploaded, every
   * plan approved and every consignment it travelled in is a row that
   * already exists. `timelineOf` turns those into the lines; this route only
   * fetches them.
   *
   * It reads the audit register, which is in the access area and which this
   * user almost certainly cannot read. That is deliberate and it is not a
   * hole: the case itself has already been through `req.scoped`, so a case
   * that is not this user's answers 404 above before anything is fetched;
   * the query is pinned to that one case; and `timelineOf` passes through
   * only the moves it names. A dentist gets the dates of their own case, not
   * the audit trail.
   */
  r.get('/:ref/timeline',
    authorize('cases', 'read'),
    async (req, res, next) => {
      try {
        const found = await req.db.findOne(req.collection, req.scoped({ ref: req.params.ref }));
        if (!found) return notYours(res);

        const [events, files, plans, approvals, consignments] = await Promise.all([
          req.db.find('audit_events', { entity: 'case', entity_ref: found.ref },
            { sort: { at: 1 }, limit: 500 }),
          req.db.find('files', { case_id: found._id }, { limit: 500 }),
          req.db.find('plans', { case_id: found._id }, { limit: 50 }),
          req.db.find('approvals', { case_ref: found.ref }, { limit: 50 }),
          req.db.find('consignments', { case_id: found._id }, { limit: 50 }),
        ]);

        const rows = events.rows ?? [];
        const raised = rows.find((e) => e.action === 'create');
        const moves = rows
          .filter((e) => e.action === 'case.state')
          .map((e) => ({ to: e.after, at: e.at, by_name: e.actor_name ?? null, reason: e.reason ?? null }));

        res.json({
          ref: found.ref,
          standing: standingOf(found),
          lines: timelineOf({
            caseRow: { ...found, created_by_name: raised?.actor_name ?? null },
            moves,
            files: files.rows ?? [],
            plans: plans.rows ?? [],
            approvals: approvals.rows ?? [],
            consignments: consignments.rows ?? [],
          }),
        });
      } catch (e) { next(e); }
    });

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
  /**
   * Correcting what was typed on a case.
   *
   * Gaurav, 07-12-2026: "if there is a spelling mistake, or an upload which
   * already did but never committed, or if that has to be changed before any
   * other party is getting on that — that is doable if that is not causing
   * any harm... if that mistake is not causing any harm then you should give
   * edit access to rectify that mistake."
   *
   * There was no way at all to correct a case. The case form is the longest
   * in the portal and the one a dentist fills in fastest, between patients,
   * and a mistyped chief complaint or the wrong supply type was permanent.
   *
   * The standard this is held to is 21 CFR 11.10(e): the audit trail records
   * every change, and a change must not obscure what was recorded before it.
   * So the test for "may this be corrected" is not whether the record
   * matters — the ones that matter most have the best trails — it is whether
   * the original is kept. It is, with the before and after on every edit.
   *
   * Deliberately narrower than the create in three ways.
   *
   * `patient_id` is not here. Moving a case to a different patient is not a
   * typo; it is a different case, and the route for that is to cancel this
   * one and raise another, which leaves both on the record.
   *
   * `dentist_id` is not here either, for the same reason it is not on the
   * create: a clinician must not be able to file a case against somebody
   * else's chair by typing an id.
   *
   * And `declaration` is not here. It is the dentist affirming, on a date,
   * under their own login, that the details and the consent are right. That
   * is evidence of a moment and cannot be amended into existence later —
   * the same rule that keeps `consent_at` off the patient correction.
   */
  r.post('/:ref',
    authorize('cases', 'update'),
    validate(newCase.partial().omit({ patient_id: true, dentist_id: true, declaration: true })),
    async (req, res, next) => {
      try {
        const found = await req.db.findOne('cases', req.scoped({ ref: req.params.ref }));
        if (!found) return notYours(res);

        // "Before any other party is getting on that" is the rule, and an
        // approved plan is the moment another party has committed: the
        // treating dentist sealed a plan built from this prescription, and
        // quietly editing what they planned from would make the seal cover
        // something it never saw.
        const plan = await req.db.findOne('plans', req.scopedFor('plans', {
          case_id: String(found._id), state: 'approved',
        }));
        if (plan) {
          return res.status(409).json({
            code: 'WRONG_STATE',
            error: 'A plan has been approved on this case, so the prescription it was '
              + 'planned from is not edited. Supersede the plan and raise a new one.',
          });
        }
        if (['dispatched', 'delivered', 'in_treatment', 'closed', 'cancelled'].includes(found.state)) {
          return res.status(409).json({
            code: 'WRONG_STATE',
            error: 'This case has left the building. Raise what changed on the case rather than editing it.',
          });
        }

        // `rx` is replaced whole when it is sent, not merged, because a
        // half-sent sheet whose old answers survive underneath is worse than
        // one that is plainly wrong: nobody can tell which answers the
        // dentist stands behind.
        const updated = await req.db.update('cases', { _id: found._id }, {
          ...req.body, updated_at: new Date(), updated_by: req.user.id,
        });

        await req.audit('case.update', 'case', found.ref, { before: found, after: updated });
        res.json(req.redact(updated));
      } catch (e) { next(e); }
    });

  /**
   * Which tray the patient is actually on.
   *
   * Asked for after the fit-and-remake SOP of 07-12-2026, where it is the
   * fact the whole fault rule rests on. Align's own warranty covers a
   * mid-course correction unless there has been a change in treatment plan,
   * patient compliance or dental anatomy — and compliance cannot be told
   * from a plan that is wrong unless somebody knows where the patient
   * actually is. Without it every disputed remake is one person's word
   * against another's.
   *
   * The treating dentist says it, because they are the only one who sees the
   * patient. `authorize('cases', 'update')` rather than a move, because this
   * is not a state change: a case in treatment stays in treatment whether
   * the patient is on tray 3 or tray 30.
   *
   * Either arch alone. An upper and a lower do not advance together once one
   * of them has been held back a step, which is the commonest thing to
   * happen when a tray does not seat.
   *
   * Never computed from the approval date and a two-week cycle. A figure
   * that is always available and sometimes wrong is worse than one that is
   * sometimes missing and always true — and the gap between planned and
   * actual is the very thing being measured, so a portal that guessed the
   * actual would be marking its own homework.
   */
  r.post('/:ref/tray',
    authorize('cases', 'update'),
    validate(z.object({
      upper_tray: z.number().int().min(0).max(120).nullish(),
      lower_tray: z.number().int().min(0).max(120).nullish(),
    }).refine((v) => v.upper_tray != null || v.lower_tray != null, {
      message: 'Say which tray the patient is on, for at least one arch.',
    })),
    async (req, res, next) => {
      try {
        const found = await req.db.findOne('cases', req.scoped({ ref: req.params.ref }));
        if (!found) return notYours(res);

        // Only once there is something to be on. Before the sets are
        // released there is no tray in the patient's mouth, and a number
        // recorded then would be somebody testing the field.
        const WEARING = ['released', 'in_production', 'dispatched', 'delivered', 'in_treatment'];
        if (!WEARING.includes(found.state)) {
          return res.status(409).json({
            code: 'WRONG_STATE',
            error: 'Record the tray once the aligners have been released to the patient.',
          });
        }

        // Not more trays than the approved plan has. A patient cannot be on
        // upper 30 of a 22-tray plan, and the plan is the thing that knows.
        const plan = await req.db.findOne('plans', req.scopedFor('plans', {
          case_id: String(found._id), state: 'approved',
        }));
        for (const [arch, cap] of [['upper', plan?.upper_count], ['lower', plan?.lower_count]]) {
          const said = req.body[`${arch}_tray`];
          if (said != null && cap != null && said > cap) {
            return res.status(409).json({
              code: 'GUARD',
              error: `The approved plan has ${cap} ${arch} trays, so the patient cannot be on ${arch} ${said}.`,
            });
          }
        }

        const patch = { tray_said_at: new Date(), tray_said_by: req.user.id };
        if (req.body.upper_tray != null) patch.upper_tray = req.body.upper_tray;
        if (req.body.lower_tray != null) patch.lower_tray = req.body.lower_tray;

        const updated = await req.db.update('cases', { _id: found._id }, {
          ...patch, updated_at: new Date(), updated_by: req.user.id,
        });
        await req.audit('case.tray', 'case', found.ref, {
          before: { upper_tray: found.upper_tray ?? null, lower_tray: found.lower_tray ?? null },
          after: { upper_tray: updated.upper_tray ?? null, lower_tray: updated.lower_tray ?? null },
        });
        res.json(req.redact(updated));
      } catch (e) { next(e); }
    });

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
        // The case's own plan, found through the plan's `case_id` rather
        // than through a copy of the plan id on the case.
        //
        // That copy was the bug, and it was two bugs at once. The Case model
        // never declared `plan_id`, so against a real database the field was
        // dropped on save and `found.plan_id` was always undefined — which
        // meant `plan_approved` could never be satisfied and no case could
        // ever be released. In the dev portal, where nothing validates, the
        // seeded value was there and three cases shared one plan that
        // belonged to a fourth: the guard would have read another case's
        // approval. Neither showed up, because both ends agreed.
        plan: found._id ? await latestPlan(req, found._id) : null,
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
