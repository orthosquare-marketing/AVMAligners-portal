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
  dentist_id: z.string().min(1),
  supply_type: z.enum(['full', 'phased']),
  product: z.string().min(1),
  prescription: z.string().nullish(),
  records: z.array(z.string()).default([]),
  needed_by: z.coerce.date().nullish(),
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

  r.post('/',
    authorize('cases', 'create'),
    validate(newCase),
    create({ entity: 'case', refKind: 'case', scopeField: 'partner_id' }));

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
      }),
    }));

  return r;
}
