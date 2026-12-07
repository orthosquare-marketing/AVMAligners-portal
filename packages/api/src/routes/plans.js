// Treatment plans, and the medicolegal approval.
//
// This is the part of the portal that matters most. Nothing is made for a
// patient without an orthodontist's approval, and that approval has to still
// be true a year later when somebody asks what exactly was approved. Both of
// those are enforced here and nowhere else.
//
// What makes an approval trustworthy, in this order:
//
//   it is personal      the password is re-entered at the moment of approving
//   it is attributable  the name and the dental council number are recorded
//   it is specific      a fingerprint of exactly what was approved is kept
//   it is final         it is written to R02, which refuses every update
//
// The fingerprint is the one people skip. Without it, "this plan was
// approved" means only that somebody pressed a button on a record that has
// since been edited. With it, a changed plan no longer matches its approval,
// and that mismatch is visible rather than silent.

import { Router } from 'express';
import { z } from 'zod';

import { move, FDI_TEETH, FDI_CONTACTS, contactKey, APPROVAL_CHECKS } from '@avm/core';
import { authorize, authorizeMove, withScope, needsModule, notYours } from '../middleware.js';
import { list, get, create } from '../handlers.js';
import { fingerprint } from '../app.js';

const validate = (schema) => (req, res, next) => {
  const r = schema.safeParse(req.body);
  if (!r.success) return next(r.error);
  req.body = r.data;
  next();
};

/** Every gap, by the one name it has. */
const CONTACT_KEYS = new Set(FDI_CONTACTS.map(([a, b]) => contactKey(a, b)));

/*
 * One IPR point: a gap, an amount and a stage.
 *
 * The gap has to be a gap this portal knows about. A planner cannot ask for
 * enamel to be taken between the upper right wisdom tooth and the lower left
 * canine, and before the chart there was nothing to stop them writing it:
 * the field took any JSON at all.
 *
 * The cap on the amount is 1mm per contact, which is the upper end of what
 * is considered safe interproximal reduction anywhere in the literature —
 * roughly half the enamel thickness at a contact. A planner who means 3mm
 * means extraction, which is the dentist's call and a different field.
 */
const iprPoint = z.object({
  between: z.string().refine((s) => CONTACT_KEYS.has(s), 'Not a gap between two neighbouring teeth.'),
  mm: z.number().min(0.1).max(1),
  stage: z.number().int().min(1).max(120),
});

/** One attachment: a tooth, and the stage it is bonded at. */
const attachment = z.object({
  tooth: z.enum(FDI_TEETH),
  stage: z.number().int().min(1).max(120),
  note: z.string().max(200).nullish(),
});

const newPlan = z.object({
  case_id: z.string().min(1),
  // The 3D plan arrives as an upload, not as a name typed into a box. It is
  // attached through /plans/:ref/plan-file once the file exists.
  plan_file_id: z.string().nullish(),
  ipr_chart: z.array(iprPoint).max(FDI_CONTACTS.length * 4).nullish(),
  attachments: z.array(attachment).max(FDI_TEETH.length * 4).default([]),
  staging: z.any().nullish(),
  upper_count: z.number().int().min(0).max(120).nullish(),
  lower_count: z.number().int().min(0).max(120).nullish(),
});

/**
 * Exactly what an approval covers. Nothing else from the plan goes in, so a
 * typo corrected in a note does not invalidate an approval, and a changed
 * tray count does.
 */
export function approvalPayload(plan) {
  return {
    plan_id: String(plan._id),
    version: plan.version ?? 1,
    case_id: plan.case_id,
    // The plan the dentist actually watched. Swapping the film after the
    // seal has to break the fingerprint, or the approval covers a plan
    // nobody approved.
    plan_file_id: plan.plan_file_id,
    upper_count: plan.upper_count,
    lower_count: plan.lower_count,
    ipr_chart: plan.ipr_chart ?? null,
    attachments: plan.attachments ?? [],
    staging: plan.staging ?? null,
  };
}

export function planRoutes() {
  const r = Router();

  r.use(needsModule('M11'), withScope('plans'));

  /**
   * Whose plan is this?
   *
   * A plan names its case and nothing else: the patient and the treating
   * dentist hang off the case, one hop further out. So the list asked for
   * `patient` and `dentist` and got neither — `byRef` had no patient at all,
   * and a plan has no `patient_id` for it to key on. Every row showed a dash
   * where the person's name belongs, for every single reader including
   * Management.
   *
   * Gaurav, 07-12-2026: "I can't see patient's name, dentist's name when we
   * see cases and records and treatment plans."
   *
   * Two hops, done once for the whole page rather than per row. Both go
   * through scope and redaction like any other read, so a reader who may not
   * see a patient's name still does not see it — they see the line left out,
   * which is the rule, rather than a database key.
   */
  const withPeople = async (req, plans) => {
    if (!plans.length) return;
    const caseIds = [...new Set(plans.map((x) => String(x.case_id)).filter(Boolean))];
    if (!caseIds.length) return;

    const { rows: cases } = await req.db.find(
      'cases', req.scopedFor('cases', { _id: { $in: caseIds } }), { limit: caseIds.length });
    const caseById = new Map(cases.map((c) => [String(c._id), c]));

    const patientIds = [...new Set(cases.map((c) => String(c.patient_id)).filter(Boolean))];
    const dentistIds = [...new Set(cases.map((c) => String(c.dentist_id)).filter(Boolean))];

    const { rows: patients } = patientIds.length
      ? await req.db.find('patients', req.scopedFor('patients', { _id: { $in: patientIds } }),
        { limit: patientIds.length })
      : { rows: [] };
    const { rows: dentists } = dentistIds.length
      ? await req.db.find('dentists', req.scopedFor('dentists', { _id: { $in: dentistIds } }),
        { limit: dentistIds.length })
      : { rows: [] };

    const patientById = new Map(patients.map((x) => [String(x._id), req.redact(x)]));
    const dentistById = new Map(dentists.map((x) => [String(x._id), req.redact(x)]));

    for (const plan of plans) {
      const c = caseById.get(String(plan.case_id));
      if (!c) continue;
      const pt = patientById.get(String(c.patient_id));
      const dr = dentistById.get(String(c.dentist_id));
      // A name the reader may not have is left out, never shown as a key.
      if (pt) plan.patient = { ref: pt.ref ?? null, name: pt.patient_name ?? pt.patient_code ?? null };
      if (dr) plan.dentist = { ref: dr.ref ?? null, name: dr.name ?? null };
    }
  };

  r.get('/',
    authorize('cases', 'read'),
    list({
      filterable: ['state', 'case_id'],
      with: ['case'],
      byRef: {
        case: { from: 'cases', key: 'case_id' },
      },
      sort: { updated_at: 1 },
      enrich: withPeople,
    }));

  r.get('/:ref',
    authorize('cases', 'read'),
    async (req, res, next) => {
      try {
        const found = await req.db.findOne('plans', req.scoped({ _id: req.params.ref }));
        if (!found) return notYours(res);

        // Alongside the plan, whether its approval still matches it. A plan
        // that says 'approved' and does not match its sealed approval is the
        // single most important thing anybody looking at this screen could
        // be told, so it is not left for them to work out.
        let approval = null;
        let matches = null;
        if (found.approval_id) {
          approval = await req.db.findOne('approvals', { _id: found.approval_id });
          if (approval) {
            matches = approval.payload_fingerprint === fingerprint(approvalPayload(found));
          }
        }

        res.json({
          ...req.redact(found),
          approval: approval ? req.redact(approval) : null,
          approval_matches: matches,
        });
      } catch (e) { next(e); }
    });

  r.post('/',
    authorize('cases', 'create'),
    validate(newPlan),
    async (req, res, next) => {
      try {
        // A refinement is a new plan under the same case, not an edit of the
        // old one. The version is worked out here so two planners cannot
        // both decide they are version 2.
        const { rows } = await req.db.find('plans', { case_id: req.body.case_id }, { limit: 100 });
        req.body.version = rows.length + 1;
        req.body.planner_id = req.user.id;

        const theCase = await req.db.findOne('cases', { _id: req.body.case_id });
        if (!theCase) return res.status(400).json({ error: 'No such case.' });

        // A case with no partner cannot carry a plan, and saying so here is
        // the whole difference between a sentence and a mystery. Without
        // this the refusal arrived as a mongoose validation error dressed up
        // as "Some of that is not right", which tells a planner nothing at
        // all about a case they cannot plan.
        if (!theCase.partner_id) {
          return res.status(409).json({
            error: `Case ${theCase.ref ?? ''} has no channel partner on it, `
              + 'so a plan cannot be raised against it. Admin has to put the '
              + 'case on its partner first.',
            code: 'NO_PARTNER',
          });
        }

        // The partner, the chair and the reference go through `fixed`, not
        // through the body — and that distinction is the bug this route had
        // from the day it was written.
        //
        // `create()` deletes `partner_id` off the body on purpose, because
        // on every other route the partner comes from the caller's own token
        // and a partner id arriving in a request body is somebody writing
        // into another partner's book. This route is the exception: a plan's
        // partner comes from its case, and it was setting `req.body
        // .partner_id` a line before the handler threw it away. The plan
        // then reached the database with no partner and mongoose refused it.
        //
        // It failed every single time on the real database and never once in
        // the tests, because the in-memory store does not enforce `required`
        // — the exact trap CLAUDE.md warns about. Found on 07-12-2026 by
        // Gaurav pressing Start the plan on the live portal, on two
        // unrelated cases, during the walkthrough. No plan had ever been
        // created through this route: all sixteen in the portal were seeded.
        //
        // `fixed` is applied after the body is stripped, which is where
        // anything a route works out for itself belongs.
        return create({
          entity: 'plan',
          refKind: null,
          scopeField: null,
          fixed: {
            partner_id: String(theCase.partner_id),
            // The treating dentist comes with the case. Without it on the
            // plan the person who has to seal the approval cannot see the
            // thing they are being asked to sign.
            dentist_id: theCase.dentist_id ? String(theCase.dentist_id) : null,
            case_ref: theCase.ref ?? null,
          },
        })(req, res, next);
      } catch (e) { next(e); }
    });

  // A plan is edited only while it is the planner's working copy.
  r.post('/:ref',
    authorize('cases', 'update'),
    validate(newPlan.partial().omit({ case_id: true })),
    async (req, res, next) => {
      try {
        const found = await req.db.findOne('plans', req.scoped({ _id: req.params.ref }));
        if (!found) return notYours(res);

        if (found.state === 'approved' || found.state === 'superseded') {
          // The whole point. An approved plan is not edited; it is superseded
          // by a new one, which is approved on its own merits.
          return res.status(409).json({
            error: 'An approved plan is never edited. Supersede it and build a new one.',
            code: 'WRONG_STATE',
          });
        }
        if (found.state === 'waiting_approval') {
          return res.status(409).json({
            error: 'This plan is with the orthodontist. Ask for it back before changing it.',
            code: 'WRONG_STATE',
          });
        }

        const updated = await req.db.update('plans', { _id: found._id }, {
          ...req.body, updated_at: new Date(), updated_by: req.user.id,
        });
        await req.audit('plan.update', 'plan', found._id, { before: found, after: updated });
        res.json(req.redact(updated));
      } catch (e) { next(e); }
    });

  /**
   * The approval.
   *
   * Not a state change with a flag set afterwards — the sealed row in R02 is
   * written first, and only then does the plan move. If the register write
   * fails, nothing moves, and the portal has no approved plan rather than an
   * approved plan with no evidence behind it. That order is deliberate and
   * it is the opposite of what is convenient.
   */
  r.post('/:ref/approve',
    needsModule('M12'),
    authorize('approval', 'approve'),
    validate(z.object({
      password_reentered: z.boolean(),
      approver_registration: z.string().min(1).nullish(),
      note: z.string().optional(),
      // What the dentist confirms they looked at. Recorded in the register
      // row beside the seal; the guard decides which of them are required
      // for this particular plan, because a plan with no attachments has
      // nothing to review.
      checks: z.object(
        Object.fromEntries(APPROVAL_CHECKS.map((k) => [k, z.boolean().default(false)])),
      ).default({}),
    })),
    async (req, res, next) => {
      try {
        const found = await req.db.findOne('plans', req.scoped({ _id: req.params.ref }));
        if (!found) return notYours(res);

        // The register names the case by its reference, never by its id — it
        // is read by auditors and quoted down telephones. A plan made before
        // the reference was copied onto it still has to seal correctly, so
        // the case is the fallback rather than the id.
        const theCase = await req.db.findOne('cases', { _id: found.case_id });
        const caseRef = found.case_ref ?? theCase?.ref ?? null;
        if (!caseRef) {
          return res.status(409).json({
            error: 'This plan is not attached to a case that can be named, so it cannot be sealed.',
            code: 'GUARD',
          });
        }

        const print = fingerprint(approvalPayload(found));

        const ctx = {
          password_reentered: req.body.password_reentered === true,
          approver_name: req.user.name,
          payload_fingerprint: print,
          checks: req.body.checks ?? {},
        };

        const out = move('plan', found, 'approved', req.user, ctx);
        if (!out.ok) {
          const status = out.code === 'NOT_YOURS_TO_MOVE' ? 403 : 409;
          return res.status(status).json({ error: out.reason, code: out.code });
        }

        // R02 first. Append-only, and it refuses every update and delete.
        const sealed = await req.db.insert('approvals', {
          at: new Date(),
          case_ref: caseRef,
          plan_id: String(found._id),
          plan_version: found.version ?? 1,
          approver_name: req.user.name,
          approver_registration: req.body.approver_registration ?? null,
          payload_fingerprint: print,
          upper_count: found.upper_count,
          lower_count: found.lower_count,
          password_reentered: true,
          // Sealed with the approval, not kept on the plan: the register row
          // is the evidence and a plan can be superseded. What the dentist
          // confirmed they had looked at is part of what they signed.
          checks: Object.fromEntries(
            APPROVAL_CHECKS.map((k) => [k, (req.body.checks ?? {})[k] === true]),
          ),
          note: req.body.note ?? null,
          actor_id: req.user.id,
          actor_role: req.user.role,
          actor_name: req.user.name,
          created_by: req.user.id,
          release: req.release,
        });

        const updated = await req.db.update('plans', { _id: found._id }, {
          ...out.patch,
          approval_id: String(sealed._id),
          approved_by: req.user.id,
          approved_at: new Date(),
          updated_at: new Date(),
          updated_by: req.user.id,
        });

        await req.audit('plan.approved', 'plan', found._id, {
          before: out.audit.before, after: 'approved',
        });

        // The case follows its plan. The lifecycle names the orthodontist as
        // the one who moves a case to approved, and this is the act in which
        // they do it — there is no second screen where an approved plan is
        // approved again, and the approval queue holds plans, not cases, so
        // a case left behind here could never be moved by anybody.
        //
        // The seal is already written and stands whatever happens next: it is
        // the medicolegal record of what was approved, and unwinding it
        // because a later step failed would be destroying the evidence. If
        // the case cannot follow, the answer says so and names the reason.
        let caseState = null;
        let caseHeld = null;
        if (theCase) {
          // The guard reads the plan itself, not a flag, so it is handed the
          // plan as it now stands — approved, with its seal on it.
          const step = move('case', theCase, 'approved', req.user, { plan: updated });
          if (step.ok) {
            const movedCase = await req.db.update('cases', { _id: theCase._id }, {
              ...step.patch, updated_at: new Date(), updated_by: req.user.id,
            });
            await req.audit(step.audit.action, 'case', theCase.ref, {
              before: step.audit.before, after: step.audit.after,
            });
            caseState = movedCase.state;
          } else {
            caseState = theCase.state;
            caseHeld = step.reason;
          }
        }

        // The other plans on the case.
        //
        // Gaurav, 07-12-2026: a planner sends the dentist several plans and
        // the dentist picks the best one. So the plans on a case are
        // options, and approving one answers all of them — the rest are not
        // rejected, which would read as a fault in the planning, and they
        // are not left sitting in `waiting_approval` either, which is worse:
        // the turns table would go on telling the dentist that three plans
        // are waiting on them when they have already chosen.
        //
        // After the seal and after the case, and nothing here is unwound if
        // it fails. The approval is the medicolegal record and it stands; a
        // sibling that could not be set aside is a tidying job, not a reason
        // to destroy evidence. Each is moved through the lifecycle rather
        // than written directly, so the audit trail reads the same as any
        // other move and the `by` list still decides.
        const setAside = [];
        const heldAside = [];
        const { rows: siblings } = await req.db.find(
          'plans', { case_id: String(found.case_id) }, { limit: 200 },
        );
        for (const other of siblings ?? []) {
          if (String(other._id) === String(found._id)) continue;
          if (!['draft', 'with_lead', 'waiting_approval'].includes(other.state)) continue;

          const reason = `Plan ${updated.version ?? 1} was chosen.`;
          const aside = move('plan', other, 'not_chosen', req.user, { reason });
          if (!aside.ok) {
            heldAside.push({ version: other.version ?? null, reason: aside.reason });
            continue;
          }
          await req.db.update('plans', { _id: other._id }, {
            ...aside.patch, updated_at: new Date(), updated_by: req.user.id,
          });
          await req.audit(aside.audit.action, 'plan', other._id, {
            before: aside.audit.before, after: aside.audit.after, reason,
          });
          setAside.push(other.version ?? null);
        }

        res.json({
          ...req.redact(updated),
          approval: req.redact(sealed),
          approval_matches: true,
          case_state: caseState,
          case_held: caseHeld,
          set_aside: setAside,
          set_aside_held: heldAside.length ? heldAside : null,
        });
      } catch (e) { next(e); }
    });

  // Send back, supersede, submit for approval, pass on, set aside.
  //
  // This was two desks: moves to `draft` or `superseded` were authorised as
  // approval work and the rest as case work, so that a planner could not
  // supersede an approved plan. The optional planning-lead review broke
  // that split in half — a lead denying a plan moves it to `draft`, which
  // is planning work by any reading, and the lead holds R on approval, so
  // the denial was refused by the area check before the lifecycle was ever
  // consulted.
  //
  // So the spine's own rule instead, which is what every other state route
  // does: read on the record's own area, and the lifecycle's `by` list
  // decides who may make each move. A planner still cannot supersede an
  // approved plan, because `supersede` names the dentist and nobody else —
  // the refusal now comes from the move rather than from the area, which is
  // where it belonged all along.
  r.post('/:ref/state',
    validate(z.object({
      to: z.string().min(1),
      reason: z.string().optional(),
      // What the dentist said about particular teeth when sending it back.
      // Gaurav, 08-12-2026: "the dentist taps a tooth and leaves a note when
      // sending a plan back, so the planner knows exactly what to change."
      tooth_notes: z.array(z.object({
        tooth: z.enum(FDI_TEETH),
        note: z.string().min(1).max(500),
      })).max(FDI_TEETH.length).default([]),
    })),
    (req, res, next) => {
      // Answered before the access check, so somebody who could approve is
      // told where to do it rather than simply refused.
      if (req.body.to === 'approved') {
        return res.status(400).json({
          error: 'An approval is made at /approve, where it is sealed.',
        });
      }
      return next();
    },
    authorizeMove('cases'),
    async (req, res, next) => {
      try {
        const found = await req.db.findOne('plans', req.scoped({ _id: req.params.ref }));
        if (!found) return notYours(res);

        const out = move('plan', found, req.body.to, req.user, { reason: req.body.reason });
        if (!out.ok) {
          const status = out.code === 'NOT_YOURS_TO_MOVE' ? 403 : 409;
          return res.status(status).json({ error: out.reason, code: out.code });
        }

        /*
         * Tooth notes, appended, on the move that sends the plan back.
         *
         * Appended and never replaced: a plan can go back more than once,
         * and the second send-back is usually about whether the first was
         * acted on. Overwriting the last round's notes would obscure what
         * was previously recorded, which 21 CFR 11.10(e) does not allow and
         * which is exactly what the planner needs to read.
         *
         * `sent_back` counts the rounds, so a note carries which round it
         * belongs to — the only thing that tells a planner whether they are
         * reading this round's note or last round's.
         */
        const back = req.body.to === 'draft' && found.state === 'waiting_approval';
        const round = (found.sent_back ?? 0) + (back ? 1 : 0);
        const notes = back
          ? (req.body.tooth_notes ?? []).map((n) => ({
            tooth: n.tooth,
            note: n.note.trim(),
            round,
            at: new Date(),
            by: req.user.id,
          }))
          : [];

        const updated = await req.db.update('plans', { _id: found._id }, {
          ...out.patch,
          ...(back ? { sent_back: round } : {}),
          ...(notes.length ? { tooth_notes: [...(found.tooth_notes ?? []), ...notes] } : {}),
          updated_at: new Date(),
          updated_by: req.user.id,
        });
        await req.audit(out.audit.action, 'plan', found._id, {
          before: out.audit.before, after: out.audit.after, reason: req.body.reason,
        });
        res.json(req.redact(updated));
      } catch (e) { next(e); }
    });

  /**
   * Which uploaded file is the plan.
   *
   * The file is uploaded first, against this plan, through /api/files. This
   * names it as the one the dentist will watch and the approval will seal.
   */
  r.post('/:ref/plan-file',
    authorize('cases', 'update'),
    validate(z.object({ file_id: z.string().min(1) })),
    async (req, res, next) => {
      try {
        const found = await req.db.findOne('plans', req.scoped({ _id: req.params.ref }));
        if (!found) return notYours(res);
        if (!['draft', 'waiting_approval'].includes(found.state)) {
          return res.status(409).json({
            error: 'An approved plan is not re-filmed. Supersede it and plan again.',
            code: 'WRONG_STATE',
          });
        }

        // The file has to exist, and to have been uploaded against this very
        // plan. Otherwise a file id somebody happens to know becomes the
        // thing a dentist seals.
        const film = await req.db.findOne('files', {
          _id: req.body.file_id, kind: 'setup', plan_id: String(found._id),
        });
        if (!film) {
          return res.status(400).json({ error: 'That file is not a 3D plan uploaded against this plan.' });
        }

        const updated = await req.db.update('plans', { _id: found._id }, {
          plan_file_id: String(film._id),
          updated_at: new Date(),
          updated_by: req.user.id,
        });
        await req.audit('plan.set_file', 'plan', found.ref ?? String(found._id), {
          before: { plan_file_id: found.plan_file_id ?? null },
          after: { plan_file_id: String(film._id) },
        });
        res.json(req.redact(updated));
      } catch (e) { next(e); }
    });

  /**
   * Taking the film or the IPR chart back off a draft.
   *
   * Asked for by Gaurav on 07-12-2026, going through Dr. Kanchan's seat:
   * "when we upload the plan, give there one more option like delete option
   * in the video section and IPR chart section."
   *
   * Which is the ordinary case and there was no way to do it. A planner
   * uploads the wrong film, or renders the staging again, and until now the
   * only way out was a whole new version of the plan — a version number
   * burned on a mistake nobody had seen yet, and a case history that reads
   * as three attempts when there was one.
   *
   * Only while it is a draft. Once a plan has gone to the dentist the film
   * is the thing they are being asked to seal, and once sealed the
   * fingerprint covers it: an approved plan is superseded, never edited, and
   * this route says so rather than letting the attempt through to fail
   * somewhere less obvious. `waiting_approval` is deliberately excluded even
   * though `plan-file` above allows it — replacing a film under a dentist
   * who is halfway through watching it is worse than making them wait for a
   * new version.
   */
  r.post('/:ref/remove',
    authorize('cases', 'update'),
    validate(z.object({ what: z.enum(['plan_file', 'ipr_chart']) })),
    async (req, res, next) => {
      try {
        const found = await req.db.findOne('plans', req.scoped({ _id: req.params.ref }));
        if (!found) return notYours(res);
        if (found.state !== 'draft') {
          return res.status(409).json({
            error: 'Only a draft can have its film or chart taken off. '
              + 'A plan with the dentist is the plan they are reading.',
            code: 'WRONG_STATE',
          });
        }

        const field = req.body.what === 'plan_file' ? 'plan_file_id' : 'ipr_chart';
        if (found[field] === null || found[field] === undefined) {
          return res.status(409).json({
            error: 'There is nothing there to remove.',
            code: 'WRONG_STATE',
          });
        }

        const updated = await req.db.update('plans', { _id: found._id }, {
          [field]: null,
          updated_at: new Date(),
          updated_by: req.user.id,
        });
        // The bytes are not touched. The file stays in the store, under the
        // plan it was uploaded against, and retention sweeps it on its own
        // schedule — taking it off the plan is a planner changing their
        // mind, not a reason to destroy a clinical upload, and the record of
        // what was uploaded and by whom is the thing that survives here.
        await req.audit('plan.remove_file', 'plan', found.ref ?? String(found._id), {
          before: { [field]: found[field] ?? null },
          after: { [field]: null },
        });
        res.json(req.redact(updated));
      } catch (e) { next(e); }
    });

  return r;
}
