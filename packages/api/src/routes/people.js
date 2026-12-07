// Dentists and patients.
//
// A patient has no login and never will: the record exists so a tray has a
// person it was made for. A dentist did not have one either until 03-12-2026,
// when the medicolegal approval moved to the treating dentist — and an
// approval cannot be sealed by somebody who cannot sign in.
//
// So a dentist record can now carry a login. The partner asks for one, we
// issue it, and the record keeps both halves of that: who asked and when, and
// which login it became. "Who let this clinician into the portal, and on
// whose word" is a question somebody will ask one day, probably in an audit.
//
// Two things here are law rather than preference:
//
//   a patient under eighteen carries a guardian, or the record is refused
//   an erasure request removes who they are and keeps what was made
//
// The second is the one most systems get wrong in the other direction. Under
// the DPDP Act a person may ask to be erased; under the rules that govern a
// medical device, the treatment and billing record has to stay. Both are
// satisfied by removing the identifying fields and keeping the rest, which is
// what 'erased' means in the patient lifecycle.

import { Router } from 'express';
import { z } from 'zod';

import {
  move, PRACTICE_TYPES, CONSENT_METHODS, STATES, ENGAGEMENT_KINDS, dentistEngagementIsSound,
} from '@avm/core';
import { authorize, authorizeMove, withScope, needsModule, notYours } from '../middleware.js';
import { list, get, create } from '../handlers.js';

const validate = (schema) => (req, res, next) => {
  const r = schema.safeParse(req.body);
  if (!r.success) return next(r.error);
  req.body = r.data;
  next();
};

// --- dentists -------------------------------------------------------------

const pinCode = z.string().regex(/^[1-9][0-9]{5}$/, 'A pin code is six digits.');

/**
 * What the partner has to know about a dentist before we will let them near
 * a patient's plan. Decided 03-12-2026.
 *
 * The registration number and its state council are compulsory for every
 * practice type, including a visiting consultant with no clinic of their
 * own: registration belongs to the person. The clinic's name and GSTIN are
 * what become optional for them, and a personal address is asked for
 * instead.
 */
const newDentist = z.object({
  name: z.string().min(2),
  registration_number: z.string().min(3),
  state_council: z.string().min(2),
  practice_type: z.enum(PRACTICE_TYPES).default('own_clinic'),
  mobile: z.string().min(6),
  email: z.string().trim().email().transform((v) => v.toLowerCase()),
  clinic: z.string().optional(),
  clinic_address: z.string().optional(),
  clinic_gstin: z.string().optional(),
  qualification: z.string().optional(),
  years_of_practice: z.number().int().min(0).max(70).optional(),
  city: z.string().optional(),
  // The delivery address. Aligners go to the treating dentist's clinic
  // (06-12-2026), so this is not a nicety — a courier will not book without
  // it. From the spine's list, because a courier matches on the string.
  clinic_state: z.enum(STATES).optional(),
  // Which of the partner's engagements this chair sits under. Needed only
  // where the account trades both ways; the route checks that against the
  // account rather than taking it on trust.
  engagement: z.enum(ENGAGEMENT_KINDS).nullish(),
  pin_code: pinCode.optional(),
  consent: z.boolean().default(false),
});

const editDentist = newDentist.partial().omit({ consent: true }).strict();

/**
 * Which chairs are actually producing, and which have gone quiet.
 *
 * Scoped 06-12-2026, walking the portal as a channel partner. The roster
 * showed every dentist as `active` with no way to tell the one who raises a
 * case a week from the one who was approved in October and has never opened
 * anything. For a partner whose whole business is keeping chairs busy that
 * is the one thing the screen was for.
 *
 * Counted from the cases, which exist, rather than kept on the dentist where
 * it would drift the moment a case was raised. Through `req.scopedFor` so a
 * reader counts only the cases they could already read — a partner's roster
 * counts that partner's cases and nobody else's.
 *
 * `cases:read` already guards this route, so there is no role here that may
 * read a roster and not its cases.
 */
async function withActivity(req, rows) {
  const refs = rows.map((d) => d.ref).filter(Boolean);
  if (!refs.length) return;

  const ids = rows.map((d) => String(d._id));
  const { rows: cases } = await req.db.find(
    'cases',
    req.scopedFor('cases', { dentist_id: { $in: ids } }),
    { limit: 4000 },
  );

  const seen = new Map();
  for (const c of cases) {
    const key = String(c.dentist_id);
    const row = seen.get(key) ?? { cases: 0, last: null };
    row.cases += 1;
    const at = c.created_at ? new Date(c.created_at) : null;
    if (at && (!row.last || at > row.last)) row.last = at;
    seen.set(key, row);
  }

  for (const d of rows) {
    const row = seen.get(String(d._id));
    d.cases_raised = row?.cases ?? 0;
    // Null, not a date far in the past: never opened a case is a different
    // fact from opened one a long time ago, and the roster says which.
    d.last_case_at = row?.last ?? null;
  }
}

export function dentistRoutes() {
  const r = Router();
  r.use(needsModule('M04'), withScope('dentists'));

  r.get('/', authorize('cases', 'read'), list({
    filterable: ['state', 'city', 'clinic_state'],
    // Whose chair this is. Shown on every row so the table reads without
    // opening anything, and the way in from the partner screen.
    with: ['partner'],
    byRef: { partner: { from: 'partners', key: 'partner_id' } },
    sort: { name: 1 },
    enrich: withActivity,
  }));
  r.get('/:ref', authorize('cases', 'read'), get({ enrich: withActivity }));

  /**
   * The partner proposes a dentist. Admin approves them.
   *
   * It starts `proposed` rather than `active` because approving one means
   * somebody at our end has checked the Dental Council registration is real,
   * and this is the person who will seal the medicolegal approval. A clinic
   * that could make its own dentists active would be checking its own
   * paperwork.
   */
  r.post('/',
    authorize('cases', 'create'),
    validate(newDentist),
    async (req, res, next) => {
      if (!req.body.consent) {
        return res.status(400).json({
          error: 'The dentist has to agree to their details being held before the record is made.',
        });
      }
      // The portal's own clock, like every other consent in here.
      req.body.consent_at = new Date();

      // A dentist with their own clinic has to name it. A visiting
      // consultant does not — and that is the whole reason the field exists.
      if (req.body.practice_type !== 'visiting_consultant' && !req.body.clinic?.trim()) {
        return res.status(400).json({
          error: 'Name the clinic. A dentist who has none is a visiting consultant — say so instead.',
        });
      }
      // Which way this chair is supplied, held against the account that
      // owns it. An account trading both ways needs each chair to say; one
      // trading a single way needs nothing, and a chair claiming a way its
      // account does not hold is a case that would stop at production
      // asking for a brand kit nobody was ever going to make.
      const owner = await req.db.findOne('partners', { _id: req.user.partner_id });
      const sound = dentistEngagementIsSound(owner, req.body);
      if (!sound.ok) {
        return res.status(400).json({ error: sound.reason, code: sound.code });
      }

      return create({ entity: 'dentist', refKind: 'dentist', scopeField: 'partner_id' })(req, res, next);
    });

  r.post('/:ref',
    authorize('cases', 'update'),
    validate(editDentist),
    async (req, res, next) => {
      try {
        const found = await req.db.findOne('dentists', req.scoped({ ref: req.params.ref }));
        if (!found) return notYours(res);

        // Changing the registration number undoes the check on it. Otherwise
        // a record could be approved on one number and practise on another.
        const patch = { ...req.body, updated_at: new Date(), updated_by: req.user.id };
        if (req.body.registration_number
          && req.body.registration_number !== found.registration_number) {
          patch.registration_verified_at = null;
          patch.registration_verified_by = null;
          if (found.state === 'active') patch.state = 'proposed';
        }

        const updated = await req.db.update('dentists', { _id: found._id }, patch);
        await req.audit('dentist.update', 'dentist', found.ref, {});
        res.json(req.redact(updated));
      } catch (e) { next(e); }
    });

  /**
   * Admin says the registration number has been checked against the council.
   *
   * Separate from approving, on purpose: the check is the thing that takes
   * the effort, and recording it is what makes the approval afterwards mean
   * something rather than being a button somebody pressed.
   */
  r.post('/:ref/registration-checked',
    authorize('access', 'update'),
    validate(z.object({ note: z.string().max(200).optional() })),
    async (req, res, next) => {
      try {
        const found = await req.db.findOne('dentists', req.scoped({ ref: req.params.ref }));
        if (!found) return notYours(res);
        if (!found.registration_number) {
          return res.status(409).json({
            error: 'There is no registration number on this record to check.',
            code: 'WRONG_STATE',
          });
        }

        const updated = await req.db.update('dentists', { _id: found._id }, {
          registration_verified_at: new Date(),
          registration_verified_by: req.user.id,
          updated_at: new Date(),
          updated_by: req.user.id,
        });
        await req.audit('dentist.registration_checked', 'dentist', found.ref, {
          after: found.registration_number, reason: req.body.note,
        });
        res.json(req.redact(updated));
      } catch (e) { next(e); }
    });

  /**
   * The program head says an approval has waited long enough.
   *
   * She cannot approve a dentist — the registration is a clinical credential
   * and her side is commercial — but she answers for the partners waiting on
   * it, so she can make the wait visible. Admin is still the one who acts;
   * Management sees every escalation and how long it has stood.
   */
  r.post('/:ref/escalate',
    authorize('cases', 'read'),
    validate(z.object({ reason: z.string().min(5) })),
    async (req, res, next) => {
      try {
        if (!['sales_program_head', 'admin', 'super_admin'].includes(req.user.role)) {
          return res.status(403).json({
            error: 'Escalating an approval is the Sales Program Head\'s.',
            code: 'NOT_YOURS_TO_ESCALATE',
          });
        }

        const found = await req.db.findOne('dentists', req.scoped({ ref: req.params.ref }));
        if (!found) return notYours(res);
        if (found.state !== 'proposed') {
          return res.status(409).json({
            error: 'This dentist is not waiting for approval, so there is nothing to escalate.',
            code: 'WRONG_STATE',
          });
        }

        const updated = await req.db.update('dentists', { _id: found._id }, {
          escalated_at: new Date(),
          escalated_by: req.user.id,
          escalation_reason: req.body.reason,
          updated_at: new Date(),
          updated_by: req.user.id,
        });
        await req.audit('dentist.escalated', 'dentist', found.ref, { reason: req.body.reason });
        res.json(req.redact(updated));
      } catch (e) { next(e); }
    });

  /**
   * The partner asks for a login for one of their dentists.
   *
   * It is a request and not a creation: a channel partner holds nothing in
   * the access area, and the one rule that has never bent is that nobody
   * outside it makes a login. So this marks the record, and somebody who
   * does hold access issues the login afterwards.
   */
  r.post('/:ref/login-request',
    authorize('cases', 'update'),
    validate(z.object({ reason: z.string().min(5) })),
    async (req, res, next) => {
      try {
        const found = await req.db.findOne('dentists', req.scoped({ ref: req.params.ref }));
        if (!found) return notYours(res);

        if (found.user_id) {
          return res.status(409).json({
            error: 'This dentist already has a login.',
            code: 'WRONG_STATE',
          });
        }
        if (found.state !== 'active') {
          return res.status(409).json({
            error: 'This dentist is not active, so a login would be no use to them.',
            code: 'WRONG_STATE',
          });
        }

        const updated = await req.db.update('dentists', { _id: found._id }, {
          login_requested_at: new Date(),
          login_requested_by: req.user.id,
          updated_at: new Date(),
          updated_by: req.user.id,
        });
        await req.audit('dentist.login_requested', 'dentist', found.ref, {
          reason: req.body.reason,
        });
        res.json(req.redact(updated));
      } catch (e) { next(e); }
    });

  /**
   * A dentist's state moves.
   *
   * `authorizeMove`, not `authorize('cases', 'update')`. Approving a dentist
   * is Admin's, and Admin holds read on cases rather than write — the people
   * who move a record along are rarely the people who own its book. The
   * lifecycle's `by` list decides who may make each move, which is how the
   * partner can take their own dentist inactive and cannot make one active.
   */
  r.post('/:ref/state',
    authorizeMove('cases'),
    validate(z.object({ to: z.string().min(1), reason: z.string().optional() })),
    async (req, res, next) => {
      try {
        const found = await req.db.findOne('dentists', req.scoped({ ref: req.params.ref }));
        if (!found) return notYours(res);
        const out = move('dentist', found, req.body.to, req.user, { reason: req.body.reason });
        if (!out.ok) {
          return res.status(out.code === 'NOT_YOURS_TO_MOVE' ? 403 : 409)
            .json({ error: out.reason, code: out.code });
        }
        const updated = await req.db.update('dentists', { _id: found._id }, {
          ...out.patch, updated_at: new Date(), updated_by: req.user.id,
        });
        await req.audit(out.audit.action, 'dentist', found.ref, {
          before: out.audit.before, after: out.audit.after,
        });
        res.json(req.redact(updated));
      } catch (e) { next(e); }
    });

  return r;
}

// --- patients -------------------------------------------------------------

const newPatient = z.object({
  // Whose chair. Sent by a partner adding a patient on a dentist's behalf;
  // ignored when a dentist adds one themselves, because their own record
  // already answers it and a clinician should not be able to file a patient
  // against somebody else's chair by typing an id.
  dentist_id: z.string().min(1).optional(),
  patient_code: z.string().max(60).nullish(),
  patient_name: z.string().min(2),
  date_of_birth: z.coerce.date().optional(),
  sex: z.enum(['female', 'male', 'other']).optional(),
  guardian_name: z.string().nullish(),
  guardian_relationship: z.string().max(60).nullish(),
  guardian_contact: z.string().max(60).nullish(),
  consent: z.boolean().default(false),
  consent_method: z.enum(CONSENT_METHODS).optional(),
  consent_version: z.string().max(100).optional(),
});

// Correcting what was typed. Deliberately narrower than the create: no
// `dentist_id`, because moving a patient to another chair is a transfer and
// carries their cases with it; and no consent fields, because consent was
// given at a moment by a method and cannot be amended into existence later.
const editPatient = z.object({
  patient_code: z.string().min(1).optional(),
  patient_name: z.string().min(2).optional(),
  date_of_birth: z.coerce.date().nullish(),
  sex: z.enum(['female', 'male', 'other']).optional(),
  guardian_name: z.string().nullish(),
  guardian_relationship: z.string().max(60).nullish(),
  guardian_contact: z.string().max(60).nullish(),
}).strict();

/**
 * How old they are today, from the date of birth.
 *
 * Worked out rather than stored, which is the point of holding the date: a
 * seventeen-year-old turns eighteen partway through an eighteen-month
 * treatment, and a number typed in on the first day would still say
 * seventeen on the last.
 */
export function ageOn(dob, when = new Date()) {
  if (!dob) return null;
  const born = new Date(dob);
  if (Number.isNaN(born.getTime())) return null;
  let age = when.getFullYear() - born.getFullYear();
  const month = when.getMonth() - born.getMonth();
  if (month < 0 || (month === 0 && when.getDate() < born.getDate())) age -= 1;
  return age;
}

export function patientRoutes() {
  const r = Router();
  // M27, the patients module — not M04, the dentists one.
  //
  // It asked for M04 until 07-12-2026, which meant the patients screen's
  // routes were gated on a module about dentists. Nothing showed it while
  // every role that held one held the other; it surfaced the moment the
  // dentists list was taken off the treating dentist's menu, and a dentist
  // could no longer admit a patient — the thing they are most for. That is
  // what made this look, the first time, like the menu change being wrong,
  // and the menu change was reverted instead of the guard being fixed.
  r.use(needsModule('M27'), withScope('patients'));

  r.get('/', authorize('cases', 'read'), list({
    filterable: ['state'],
    with: ['dentist', 'partner'],
    byRef: {
      dentist: { from: 'dentists', key: 'dentist_id' },
      partner: { from: 'partners', key: 'partner_id' },
    },
    sort: { created_at: -1 },
  }));
  r.get('/:ref', authorize('cases', 'read'), get());

  r.post('/',
    authorize('cases', 'create'),
    validate(newPatient),
    async (req, res, next) => {
      // A minor needs a guardian named on the record, and a way to reach
      // them. Refused here rather than warned about later, because a tray
      // gets made from this. The age comes from the date of birth, so it is
      // right on the day it is asked rather than on the day it was typed.
      const age = ageOn(req.body.date_of_birth);
      if (age !== null && age < 18) {
        if (!req.body.guardian_name) {
          return res.status(400).json({
            error: 'A patient under eighteen needs a guardian named on the record.',
          });
        }
        if (!req.body.guardian_contact) {
          return res.status(400).json({
            error: 'A guardian needs a way to be reached. A name on its own is not one.',
          });
        }
      }
      // Consent is recorded, not demanded.
      //
      // It blocked the record until 07-12-2026, on the reasoning that a tray
      // gets made from it. Gaurav decided otherwise, with Dr. Kanchan, on
      // the grounds that the dentist is the one holding the consent form and
      // the portal should not stand between them and their own patient
      // record: "only patient name keep it mandatory, rest other leave."
      //
      // So the refusal is gone and the fact is not. A patient with no
      // consent recorded shows "No consent" in red on the patients list, the
      // dentist still has to make the declaration before a case can be
      // raised on them, and `consent_at` is stamped only when consent is
      // actually ticked — never backfilled, so the date continues to mean
      // the day it was given. What was a locked door is now a gap you can
      // see, which is the right trade only as long as it stays visible.
      if (req.body.consent) {
        req.body.consent_at = new Date();
      } else {
        req.body.consent = false;
        delete req.body.consent_method;
      }

      // Whose chair this patient is admitted to.
      //
      // A dentist adding their own patient needs no id: their login carries
      // the chair. A partner adding one on a dentist's behalf has to name
      // the dentist, and the lookup is scoped to the partner, so naming
      // another partner's dentist finds nothing rather than being refused —
      // the same answer as for any record that is not yours.
      //
      // The partner then comes from the dentist's record, not from the
      // token. It is the same value either way for a partner login, and it
      // is the only value available for a dentist login, who has no partner
      // on their token and should not be asked to type one.
      let chair = null;
      if (req.user.dentist_id) {
        chair = await req.db.findOne('dentists', { _id: req.user.dentist_id });
        if (!chair) {
          return res.status(400).json({
            error: 'This login is not attached to a dentist record, so it cannot add a patient.',
          });
        }
      } else {
        const given = req.body.dentist_id;
        if (!given) {
          return res.status(400).json({
            error: 'Name the treating dentist. A patient belongs to a chair, not to an account.',
          });
        }
        chair = await req.db.findOne('dentists', req.scopedFor('dentists', {
          $or: [{ _id: given }, { ref: given }],
        }));
        if (!chair) return notYours(res);
      }
      if (chair.state !== 'active') {
        return res.status(409).json({
          error: 'This dentist is not active, so no patient can be admitted to their chair.',
          code: 'WRONG_STATE',
        });
      }
      delete req.body.dentist_id;

      return create({
        entity: 'patient',
        refKind: 'patient',
        scopeField: null,
        fixed: { dentist_id: String(chair._id), partner_id: chair.partner_id },
      })(req, res, next);
    });

  /**
   * Correcting a patient record.
   *
   * Gaurav, 07-12-2026: "why there is no edit option available once the
   * patient record is created?" There was no reason. It was never built —
   * the patient had a create, a read and a state move, and nothing in
   * between — so a misspelt name or a date of birth typed a year out was
   * permanent, and the only way round it was a second record for the same
   * person. Two records for one patient is worse than any typo: the cases
   * split across them and neither says the whole treatment.
   *
   * What it will not do. It will not move the patient to another chair:
   * `dentist_id` is absent from the schema, so admitting them to the wrong
   * dentist is not corrected here. That is a transfer, not a typo, and it
   * carries the cases with it. Nor does it touch consent — consent was
   * given at a moment, by a method, and re-ticking a box later is not
   * evidence of anything. If consent needs recording again it is recorded
   * again, as its own act.
   *
   * The guardian rule is re-run rather than assumed. Correcting a date of
   * birth can turn an adult into a minor, and a minor without a named
   * guardian is exactly the record the create route refuses to make. It
   * would be a strange rule that could be walked around by typing the
   * wrong year first.
   */
  r.post('/:ref',
    authorize('cases', 'update'),
    validate(editPatient),
    async (req, res, next) => {
      try {
        const found = await req.db.findOne('patients', req.scoped({ ref: req.params.ref }));
        if (!found) return notYours(res);

        // An erased patient has no details left to correct. Answering
        // "not yours" would be a lie and 404 would invite a retry, so it
        // says what is true: the data is gone on purpose.
        if (found.state === 'erased') {
          return res.status(409).json({
            error: 'This patient record has been erased. There is nothing left to correct.',
            code: 'WRONG_STATE',
          });
        }

        const after = { ...found, ...req.body };
        const age = ageOn(after.date_of_birth);
        if (age !== null && age < 18) {
          if (!after.guardian_name) {
            return res.status(400).json({
              error: 'A patient under eighteen needs a guardian named on the record.',
            });
          }
          if (!after.guardian_contact) {
            return res.status(400).json({
              error: 'A guardian needs a way to be reached. A name on its own is not one.',
            });
          }
        }

        const patch = { ...req.body, updated_at: new Date(), updated_by: req.user.id };
        const updated = await req.db.update('patients', { _id: found._id }, patch);
        // The audit carries what changed, field by field. A correction to a
        // patient's name or date of birth is the kind of thing somebody asks
        // about months later, and "patient.update" on its own answers
        // nothing.
        await req.audit('patient.update', 'patient', found.ref, {
          before: Object.fromEntries(
            Object.keys(req.body).map((k) => [k, found[k] ?? null]),
          ),
          after: { ...req.body },
        });
        res.json(req.redact(updated));
      } catch (e) { next(e); }
    });

  // An erasure is not a clinical edit, so it is not authorised as one.
  //
  // The access matrix gives Admin only Read in cases — deliberately, because
  // Admin has no business changing a prescription or a plan. But Admin is the
  // one who answers a DPDP request, and the portal's Grievance Officer is a
  // real named person with a legal duty. So an erasure is authorised in the
  // access area, where Admin is Full, as a privacy action rather than a
  // clinical one. Every other move on a patient stays with the partner.
  const authorizePatientMove = (req, res, next) => {
    const area = req.body?.to === 'erased' ? 'access' : 'cases';
    const verb = req.body?.to === 'erased' ? 'approve' : 'update';
    return authorize(area, verb)(req, res, next);
  };

  r.post('/:ref/state',
    validate(z.object({ to: z.string().min(1), reason: z.string().optional() })),
    authorizePatientMove,
    async (req, res, next) => {
      try {
        const found = await req.db.findOne('patients', req.scoped({ ref: req.params.ref }));
        if (!found) return notYours(res);

        const out = move('patient', found, req.body.to, req.user, { reason: req.body.reason });
        if (!out.ok) {
          return res.status(out.code === 'NOT_YOURS_TO_MOVE' ? 403 : 409)
            .json({ error: out.reason, code: out.code });
        }

        const patch = { ...out.patch, updated_at: new Date(), updated_by: req.user.id };

        // The erasure. Who they are goes; what was made for them stays, with
        // the reference that every case, box and invoice already points at.
        if (req.body.to === 'erased') {
          patch.patient_name = null;
          patch.guardian_name = null;
          patch.guardian_relationship = null;
          patch.guardian_contact = null;
          patch.date_of_birth = null;
          patch.sex = null;
          patch.patient_code = found.ref;      // keep the chain readable
          patch.erased_at = new Date();
        }

        const updated = await req.db.update('patients', { _id: found._id }, patch);

        // The audit event records that an erasure happened and on whose
        // request. It does not record the name that was erased, because an
        // audit trail that keeps a copy is not an erasure.
        await req.audit(out.audit.action, 'patient', found.ref, {
          before: out.audit.before,
          after: out.audit.after,
          reason: req.body.reason,
        });

        res.json(req.redact(updated));
      } catch (e) { next(e); }
    });

  return r;
}
