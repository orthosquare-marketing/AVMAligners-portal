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

import { move } from '@avm/core';
import { authorize, withScope, needsModule, notYours } from '../middleware.js';
import { list, get, create } from '../handlers.js';

const validate = (schema) => (req, res, next) => {
  const r = schema.safeParse(req.body);
  if (!r.success) return next(r.error);
  req.body = r.data;
  next();
};

// --- dentists -------------------------------------------------------------

const newDentist = z.object({
  name: z.string().min(2),
  registration_number: z.string().optional(),
  clinic: z.string().optional(),
  city: z.string().optional(),
});

export function dentistRoutes() {
  const r = Router();
  r.use(needsModule('M04'), withScope('dentists'));

  r.get('/', authorize('cases', 'read'), list({ filterable: ['state', 'city'], sort: { name: 1 } }));
  r.get('/:ref', authorize('cases', 'read'), get());

  r.post('/',
    authorize('cases', 'create'),
    validate(newDentist),
    create({ entity: 'dentist', refKind: 'dentist', scopeField: 'partner_id' }));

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

  r.post('/:ref/state',
    authorize('cases', 'update'),
    validate(z.object({ to: z.string().min(1) })),
    async (req, res, next) => {
      try {
        const found = await req.db.findOne('dentists', req.scoped({ ref: req.params.ref }));
        if (!found) return notYours(res);
        const out = move('dentist', found, req.body.to, req.user, {});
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
  patient_code: z.string().min(1),
  patient_name: z.string().min(2),
  patient_age: z.number().int().min(0).max(120).optional(),
  guardian_name: z.string().nullish(),
  consent: z.boolean().default(false),
});

export function patientRoutes() {
  const r = Router();
  r.use(needsModule('M04'), withScope('patients'));

  r.get('/', authorize('cases', 'read'), list({ filterable: ['state'], sort: { created_at: -1 } }));
  r.get('/:ref', authorize('cases', 'read'), get());

  r.post('/',
    authorize('cases', 'create'),
    validate(newPatient),
    async (req, res, next) => {
      // A minor needs a guardian named on the record. Refused here rather
      // than warned about later, because a tray gets made from this.
      if (req.body.patient_age !== undefined
          && req.body.patient_age < 18
          && !req.body.guardian_name) {
        return res.status(400).json({
          error: 'A patient under eighteen needs a guardian named on the record.',
        });
      }
      if (!req.body.consent) {
        return res.status(400).json({
          error: 'A patient record needs consent recorded before it is created.',
        });
      }
      req.body.consent_at = new Date();
      return create({ entity: 'patient', refKind: 'patient', scopeField: 'partner_id' })(req, res, next);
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
          patch.patient_age = null;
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
