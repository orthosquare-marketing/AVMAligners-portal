// Channel partner accounts.
//
// Distributor, channel partner and OEM partner are one kind of account under
// three names, and branded or white label is a setting on it rather than a
// different kind. That is the 24-11 decision, and it is why there is one
// route set here instead of three.
//
// The interesting part is the hand-off: a sales member builds the onboarding,
// a sales head reviews it, and only Admin makes it live — and only when the
// documents are actually there. Nobody can shortcut that, because going live
// is a lifecycle move with guards rather than a field anybody can set.

import { Router } from 'express';
import { z } from 'zod';

import { creditOf } from '@avm/core';
import { authorize, authorizeMove, withScope, needsModule, notYours } from '../middleware.js';
import { list, get, create, changeState } from '../handlers.js';

const validate = (schema) => (req, res, next) => {
  const r = schema.safeParse(req.body);
  if (!r.success) return next(r.error);
  req.body = r.data;
  next();
};

const newPartner = z.object({
  name: z.string().min(2),
  type: z.enum(['distributor', 'channel_partner', 'oem']),
  white_label: z.boolean().default(false),
  territory: z.string().min(1),
  city: z.string().optional(),
  gstin: z.string().nullish(),
  agreement: z.string().nullish(),
  nda: z.string().nullish(),
  brand_profile: z.string().nullish(),
  supply_type_default: z.enum(['full', 'phased']).default('full'),
  // The lead this account came out of, where it came out of one. Naming it
  // is what carries the credit across; an account onboarded cold simply
  // leaves it out.
  from_lead: z.string().nullish(),
});

// What may be changed, and by whom, is decided by the access grid. What may
// never be changed here is the state: that is the /state route alone.
const editPartner = newPartner.partial().omit({ type: true });

export function partnerRoutes() {
  const r = Router();

  r.use(needsModule('M05'), withScope('partners'));

  r.get('/',
    authorize('partners', 'read'),
    list({ filterable: ['state', 'type', 'territory'], oneOf: ['state'], sort: { name: 1 } }));

  r.get('/:ref',
    authorize('partners', 'read'),
    get());

  /**
   * Onboarding an account.
   *
   * Where it grew out of a lead, the lead's credit is copied onto the account
   * here and then left alone. Two names can be on it: the desk that sourced
   * the lead always, and any desk that nurtured it as well — that is the
   * 02-12-2026 rule, and copying it rather than looking it up later is what
   * keeps it true after somebody changes desks or leaves.
   */
  r.post('/',
    authorize('partners', 'create'),
    validate(newPartner),
    async (req, res, next) => {
      try {
        const fromLead = req.body.from_lead ?? null;
        delete req.body.from_lead;

        if (fromLead) {
          const lead = await req.db.findOne('leads', req.scoped({ _id: fromLead }));
          if (!lead) {
            return res.status(400).json({ error: 'No such lead, or it is not yours.' });
          }
          const credit = creditOf(lead);
          req.body.from_lead_id = String(lead._id);
          req.body.sourced_by = credit.sourced_by;
          req.body.sourced_desk = credit.sourced_desk;
          req.body.nurtured_by = credit.nurtured_by;
          req.body.credit_desks = credit.desks;
        }
        return create({ entity: 'partner', refKind: 'partner', scopeField: 'owner_id' })(req, res, next);
      } catch (e) { next(e); }
    });

  r.post('/:ref',
    authorize('partners', 'update'),
    validate(editPartner),
    async (req, res, next) => {
      try {
        const found = await req.db.findOne('partners', req.scoped({ ref: req.params.ref }));
        if (!found) return notYours(res);

        // A live account's commercial terms are not edited through the same
        // door as an onboarding draft. Credit limits and price lists move
        // through Accounts and Admin, in the money area.
        if (found.state !== 'in_onboarding') {
          return res.status(409).json({
            error: 'This account is live. Its terms change through Accounts, not here.',
            code: 'WRONG_STATE',
          });
        }

        const updated = await req.db.update('partners', { _id: found._id }, {
          ...req.body, updated_at: new Date(), updated_by: req.user.id,
        });
        await req.audit('partner.update', 'partner', found.ref, {
          before: found, after: updated,
        });
        res.json(req.redact(updated));
      } catch (e) { next(e); }
    });

  /**
   * Review. A sales head says the onboarding is complete; this is not the
   * same as approving it, and it deliberately does not make the account live.
   * Recording who reviewed it is what makes the next step attributable.
   */
  r.post('/:ref/review',
    authorize('partners', 'approve'),
    validate(z.object({ note: z.string().optional() })),
    async (req, res, next) => {
      try {
        const found = await req.db.findOne('partners', req.scoped({ ref: req.params.ref }));
        if (!found) return notYours(res);
        if (found.state !== 'in_onboarding') {
          return res.status(409).json({ error: 'Only an onboarding is reviewed.', code: 'WRONG_STATE' });
        }
        if (found.reviewed_by === req.user.id) {
          return res.json(req.redact(found));
        }

        const updated = await req.db.update('partners', { _id: found._id }, {
          reviewed_by: req.user.id,
          reviewed_at: new Date(),
          review_note: req.body.note ?? null,
          updated_at: new Date(),
          updated_by: req.user.id,
        });
        await req.audit('partner.review', 'partner', found.ref, { after: req.user.id });
        res.json(req.redact(updated));
      } catch (e) { next(e); }
    });

  // Live, on hold, dormant, closed. The guards decide, not this route, and
  // the lifecycle's own list decides who: the program head empanels, and
  // nobody signs after her.
  r.post('/:ref/state',
    authorizeMove('partners'),
    validate(z.object({ to: z.string().min(1), reason: z.string().optional() })),
    changeState({ entity: 'partner' }));

  return r;
}
