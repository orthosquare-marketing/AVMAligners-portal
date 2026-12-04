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

import { hasSoleAuthority } from '@avm/core';
import { authorize, authorizeMove, withScope, needsModule } from '../middleware.js';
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
  prescription: z.string().nullish(),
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

  // The only way a case changes state. The context function fetches what the
  // guards need — the plan, and whether quality has passed — because the
  // guards are pure and the route is the thing that knows how to look.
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
      }),
    }));

  return r;
}
