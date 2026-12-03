// Users.
//
// Three rules live here and nowhere else:
//
//   the level rule       — nobody manages a user at or above their own level,
//                          so an Admin cannot touch another Admin and only
//                          Super Admin manages Admins
//   reserved permissions — roles:update, settings:update and records:delete
//                          belong to Super Admin and cannot be granted
//   no delete            — a user is disabled; the audit trail keeps every
//                          action under that name

import { Router } from 'express';
import { z } from 'zod';

import {
  canManageUser, canGrant, canGrantModule, accessOf, matrix, levelFor,
  move, byKey, LOGIN_KEYS, RESERVED, MODULES,
  MODULE_COLLECTION, scopedQuery, isDenied,
  OUT_OF_PHASE, PHASE, loginInPhase,
} from '@avm/core';
import { authorize, withScope, needsModule, notYours } from '../middleware.js';
import { list } from '../handlers.js';
import { temporaryPassword, hashPassword } from '../auth.js';

const validate = (schema) => (req, res, next) => {
  const r = schema.safeParse(req.body);
  if (!r.success) return next(r.error);
  req.body = r.data;
  next();
};

const newUser = z.object({
  name: z.string().min(2),
  email: z.string().email(),
  role: z.enum(LOGIN_KEYS),
  partner_id: z.string().nullish(),
  dentist_id: z.string().nullish(),
  territories: z.array(z.string()).default([]),
  stations: z.array(z.string()).default([]),
});

export function userRoutes() {
  const r = Router();

  r.use(needsModule('M01'), withScope('users'));

  r.get('/',
    authorize('access', 'read'),
    list({ filterable: ['role', 'state'], sort: { name: 1 } }));

  r.get('/:id',
    authorize('access', 'read'),
    async (req, res, next) => {
      try {
        const found = await req.db.findOne('users', req.scoped({ _id: req.params.id }));
        if (!found) return notYours(res);
        res.json(req.redact(found));
      } catch (e) { next(e); }
    });

  /**
   * Create a user.
   *
   * The temporary password is returned once, in this response, and is not
   * stored, logged or put in the audit event. If it is lost, the answer is a
   * new one, not a lookup — there is nowhere to look it up.
   */
  r.post('/',
    authorize('access', 'create'),
    validate(newUser),
    async (req, res, next) => {
      try {
        const level = canManageUser(req.user, req.body.role);
        if (!level.ok) return res.status(403).json({ error: level.reason, code: level.code });

        const role = byKey[req.body.role];

        // A channel partner login without a partner account would see
        // nothing at all, because scope fails closed. Better to refuse the
        // creation than hand somebody a login that shows an empty portal.
        if (role.scope === 'partner' && !req.body.partner_id) {
          return res.status(400).json({ error: 'A channel partner login needs the partner account it belongs to.' });
        }
        if (role.scope === 'territory' && !req.body.territories.length) {
          return res.status(400).json({ error: 'A sales head login needs at least one territory.' });
        }
        if (role.scope === 'station' && !req.body.stations.length) {
          return res.status(400).json({ error: 'An operator login needs at least one station.' });
        }
        // Same reasoning as the partner above: a treating dentist whose login
        // names no dentist record sees no cases, no plans and nothing to
        // approve, because scope fails closed.
        if (role.scope === 'own_chair' && !req.body.dentist_id) {
          return res.status(400).json({ error: 'A treating dentist login needs the dentist record it belongs to.' });
        }

        // A role whose work is not part of this phase gets no login. The
        // row stays in the grid and the code stays where it is; what would
        // be wrong is handing somebody a login whose every screen is
        // switched off.
        const held = req.app?.locals?.outOfPhase ?? OUT_OF_PHASE.modules;
        if (held.length && !loginInPhase(req.body.role)) {
          return res.status(409).json({
            error: `${role.name} is not part of phase ${PHASE}, so this login cannot be issued yet.`,
            code: 'OUT_OF_PHASE',
          });
        }

        const email = req.body.email.toLowerCase().trim();
        if (await req.db.findOne('users', { email })) {
          return res.status(409).json({ error: 'Somebody already has that email address.' });
        }

        const temp = temporaryPassword();
        const now = new Date();
        const created = await req.db.insert('users', {
          name: req.body.name,
          email,
          role: req.body.role,
          level: role.level,
          partner_id: req.body.partner_id ?? null,
          dentist_id: req.body.dentist_id ?? null,
          territories: req.body.territories,
          stations: req.body.stations,
          password_hash: await hashPassword(temp),
          must_change_password: true,
          failed_sign_ins: 0,
          locked_until: null,
          last_signed_in_at: null,
          state: 'invited',
          state_changed_at: now,
          state_changed_by: req.user.id,
          created_at: now,
          created_by: req.user.id,
          updated_at: now,
          updated_by: req.user.id,
        });

        await req.audit('user.create', 'user', created.email, {
          after: { name: created.name, email: created.email, role: created.role },
        });

        // A treating dentist's login is written back onto their dentist
        // record, so the link is readable from both ends: the login says
        // whose chair it is, and the record says this clinician has a way in.
        // Without it the partner's screen cannot tell whether the login it
        // asked for was ever issued.
        if (req.body.dentist_id) {
          await req.db.update('dentists', { _id: req.body.dentist_id }, {
            user_id: String(created._id),
            updated_at: now,
            updated_by: req.user.id,
          });
        }

        const { password_hash, ...safe } = created;
        res.status(201).json({
          user: req.redact(safe),
          // Said once, here. Read it out, then it is gone.
          temporary_password: temp,
          note: 'Give this to them now. It is not stored anywhere and cannot be looked up again.',
        });
      } catch (e) { next(e); }
    });

  /**
   * Reset somebody's password.
   *
   * There is nowhere to look a password up — they are stored as hashes and
   * nothing anywhere keeps the plain text — so the answer to a forgotten one
   * is a new one. This issues a fresh temporary password, says it once, and
   * makes them change it the moment they are in.
   *
   * Three things it deliberately does:
   *
   * - **The level rule applies.** Resetting somebody's password is taking
   *   their account: whoever does it reads the new password and could sign in
   *   as them. So it is bounded exactly like changing their role — only for
   *   users below your own level, which also means nobody resets their own
   *   this way. Their own is `POST /api/session/password`, which asks for the
   *   current one.
   * - **It unlocks.** Somebody who has forgotten their password has usually
   *   just spent five attempts proving it, so a reset that left the lock on
   *   would be a reset that does not work for twenty minutes.
   * - **It does not wake a disabled account.** Handing out a working
   *   credential for an account somebody deliberately turned off is how a
   *   leaver gets back in. Re-enable first, on purpose, in its own audit
   *   event.
   */
  r.post('/:id/password-reset',
    authorize('access', 'update'),
    validate(z.object({ reason: z.string().min(5) })),
    async (req, res, next) => {
      try {
        const found = await req.db.findOne('users', req.scoped({ _id: req.params.id }));
        if (!found) return notYours(res);

        const level = canManageUser(req.user, found.role);
        if (!level.ok) return res.status(403).json({ error: level.reason, code: level.code });

        if (found.state === 'disabled') {
          return res.status(409).json({
            error: 'This login is disabled. Turn it back on first, then reset the password.',
            code: 'WRONG_STATE',
          });
        }

        const temp = temporaryPassword();
        const now = new Date();
        await req.db.update('users', { _id: found._id }, {
          password_hash: await hashPassword(temp),
          must_change_password: true,
          failed_sign_ins: 0,
          locked_until: null,
          updated_at: now,
          updated_by: req.user.id,
        });

        // Every session they have open dies with the reset. A password reset
        // that leaves somebody signed in on a device is not a reset, and this
        // is the one route where that matters most: the usual reason for
        // resetting is that somebody else may have the old password.
        await req.db.updateMany('refresh_tokens', { user_id: String(found._id), revoked_at: null }, { revoked_at: now });

        // The reason is in the trail. The password never is.
        await req.audit('user.password_reset', 'user', found.email, {
          reason: req.body.reason,
        });

        res.json({
          user: req.redact({ name: found.name, email: found.email, role: found.role }),
          temporary_password: temp,
          note: 'Give this to them now. It is not stored anywhere and cannot be looked up again. They must change it when they sign in.',
        });
      } catch (e) { next(e); }
    });

  /**
   * Give somebody access beyond their role, on one module.
   *
   * The rules are in @avm/core: a grant only raises, reaches view or edit
   * and never approve, cannot exceed what the granter holds, never touches
   * the access area, and is never given to oneself. All of them refuse with
   * their own sentence, so the person reads the rule rather than "forbidden".
   */
  r.post('/:id/grant',
    authorize('access', 'update'),
    validate(z.object({
      module: z.string().min(2),
      level: z.enum(['view', 'edit']),
      reason: z.string().min(5),
    })),
    async (req, res, next) => {
      try {
        const target = await req.db.findOne('users', req.scoped({ _id: req.params.id }));
        if (!target) return notYours(res);

        // The level rule first: you may not widen the access of somebody at
        // or above your own level, any more than you may change their role.
        const manage = canManageUser(req.user, target.role);
        if (!manage.ok) return res.status(403).json({ error: manage.reason, code: manage.code });

        const out = canGrantModule(
          req.user,
          { id: String(target._id), role: target.role },
          req.body.module,
          req.body.level,
        );
        if (!out.ok) return res.status(403).json({ error: out.reason, code: out.code });

        const now = new Date();
        // One grant per module: asking again replaces it rather than
        // stacking a second row nobody will think to withdraw.
        const grants = [
          ...(target.grants ?? []).filter((g) => g.module !== req.body.module),
          {
            module: req.body.module,
            level: req.body.level,
            reason: req.body.reason,
            granted_by: req.user.id,
            granted_by_name: req.user.name ?? null,
            granted_at: now,
          },
        ];

        const updated = await req.db.update('users', { _id: target._id }, {
          grants, updated_at: now, updated_by: req.user.id,
        });

        await req.audit('user.grant', 'user', target.email, {
          after: `${req.body.module}:${req.body.level}`,
          reason: req.body.reason,
        });

        res.json(req.redact(updated));
      } catch (e) { next(e); }
    });

  /** Take a grant back. No reason needed to remove access — only to add it. */
  r.post('/:id/revoke',
    authorize('access', 'update'),
    validate(z.object({ module: z.string().min(2) })),
    async (req, res, next) => {
      try {
        const target = await req.db.findOne('users', req.scoped({ _id: req.params.id }));
        if (!target) return notYours(res);

        const manage = canManageUser(req.user, target.role);
        if (!manage.ok) return res.status(403).json({ error: manage.reason, code: manage.code });

        const had = (target.grants ?? []).find((g) => g.module === req.body.module);
        if (!had) return res.status(409).json({ error: 'There is no such grant to take back.' });

        const updated = await req.db.update('users', { _id: target._id }, {
          grants: (target.grants ?? []).filter((g) => g.module !== req.body.module),
          updated_at: new Date(),
          updated_by: req.user.id,
        });

        await req.audit('user.revoke', 'user', target.email, {
          before: `${had.module}:${had.level}`,
        });

        res.json(req.redact(updated));
      } catch (e) { next(e); }
    });

  /** What this person can actually reach, module by module, and whether it
   *  comes from the role or from a grant. The question a manager asks. */
  r.get('/:id/access', authorize('access', 'read'), async (req, res, next) => {
    try {
      const target = await req.db.findOne('users', req.scoped({ _id: req.params.id }));
      if (!target) return notYours(res);
      // Whether this person's scope reaches the module's records at all.
      // Capability without scope is a screen that answers "nothing here", so
      // a module that cannot be reached is not worth offering as a grant —
      // the refusal is correct but the choice should never have been there.
      // scope.js works on a signed-in user, whose id is `id`; a record out
      // of the database calls it `_id`. Handing the record over as it comes
      // makes every scope fall through to "own records" and deny everything,
      // which would have marked every module unreachable for everybody.
      const asUser = { ...target, id: String(target._id) };
      const modules = accessOf(target).map((m) => {
        const collection = MODULE_COLLECTION[m.module];
        return {
          ...m,
          reachable: collection
            ? !isDenied(scopedQuery(asUser, collection, {}))
            : true,
        };
      });

      res.json({
        user: { name: target.name, email: target.email, role: target.role },
        modules,
        grants: target.grants ?? [],
      });
    } catch (e) { next(e); }
  });

  /** Change a role. The level rule applies to both the old role and the new
   *  one: promoting somebody to a level at or above your own is the same
   *  thing as managing a user above your own level. */
  r.post('/:id/role',
    authorize('access', 'update'),
    validate(z.object({ role: z.enum(LOGIN_KEYS), reason: z.string().min(5) })),
    async (req, res, next) => {
      try {
        const found = await req.db.findOne('users', req.scoped({ _id: req.params.id }));
        if (!found) return notYours(res);

        for (const which of [found.role, req.body.role]) {
          const r2 = canManageUser(req.user, which);
          if (!r2.ok) return res.status(403).json({ error: r2.reason, code: r2.code });
        }

        const role = byKey[req.body.role];
        const updated = await req.db.update('users', { _id: found._id }, {
          role: req.body.role,
          level: role.level,
          updated_at: new Date(),
          updated_by: req.user.id,
        });

        await req.audit('user.role', 'user', found.email, {
          before: found.role, after: req.body.role, reason: req.body.reason,
        });

        const { password_hash, ...safe } = updated;
        res.json(req.redact(safe));
      } catch (e) { next(e); }
    });

  /** Disable or re-enable. There is no delete: the audit trail keeps every
   *  action under that name, and a deleted user makes it unreadable. */
  r.post('/:id/state',
    authorize('access', 'update'),
    validate(z.object({ to: z.string().min(1), reason: z.string().min(5) })),
    async (req, res, next) => {
      try {
        const found = await req.db.findOne('users', req.scoped({ _id: req.params.id }));
        if (!found) return notYours(res);

        const level = canManageUser(req.user, found.role);
        if (!level.ok) return res.status(403).json({ error: level.reason, code: level.code });

        // The same mover as every other entity, called directly. A user is
        // found by id rather than by a readable reference, so the generic
        // handler does not fit, and bending it to fit would have been worse
        // than four plain lines.
        const out = move('user', found, req.body.to, req.user, {
          reason: req.body.reason,
          level_ok: true,                 // checked above, against this user
        });
        if (!out.ok) {
          const status = out.code === 'NOT_YOURS_TO_MOVE' ? 403 : 409;
          return res.status(status).json({ error: out.reason, code: out.code });
        }

        const updated = await req.db.update('users', { _id: found._id }, {
          ...out.patch, updated_at: new Date(), updated_by: req.user.id,
        });

        await req.audit(out.audit.action, 'user', found.email, {
          before: out.audit.before, after: out.audit.after, reason: req.body.reason,
        });

        const { password_hash, ...safe } = updated;
        res.json(req.redact(safe));
      } catch (e) { next(e); }
    });

  return r;
}

/**
 * Granting a permission to a role. Reserved permissions refuse here, which is
 * the only place a grant can happen — so there is no sequence of clicks that
 * ends with Accounts able to delete records.
 */
export function roleRoutes() {
  const r = Router();

  r.use(needsModule('M02'));

  r.get('/', authorize('access', 'read'), (req, res) => {
    res.json({
      logins: LOGIN_KEYS.map((k) => ({ ...byKey[k] })),
      reserved: RESERVED,
      note: 'Access comes from the grid in the spine. A new role is a new row there.',
    });
  });

  /**
   * The matrix: every role against every module.
   *
   * Derived from the area grid rather than kept beside it. Two sources for
   * the same answer drift, and the one being enforced has to be the one on
   * the screen or the screen is a decoration.
   */
  r.get('/matrix', authorize('access', 'read'), (req, res) => {
    res.json({
      modules: MODULES.map((m) => ({ key: m.key, name: m.name, area: m.area, built: m.built })),
      roles: matrix(),
      levels: { 0: 'none', 1: 'view', 2: 'edit', 3: 'full' },
      note: 'A role sets the floor. A grant on a user raises one module to view or edit, never to approve.',
    });
  });

  r.post('/:role/grant',
    authorize('access', 'approve'),
    validate(z.object({ permission: z.string().min(1), reason: z.string().min(5) })),
    async (req, res, next) => {
      try {
        const out = canGrant(req.user, req.params.role, req.body.permission);
        if (!out.ok) return res.status(403).json({ error: out.reason, code: out.code });
        await req.audit('role.grant', 'role', req.params.role, {
          after: req.body.permission, reason: req.body.reason,
        });
        res.json({ ok: true });
      } catch (e) { next(e); }
    });

  return r;
}

/**
 * The audit trail.
 *
 * Read-only, and there is deliberately no route that writes to it from
 * outside: events are written by the app on every request, not by anybody
 * choosing to record one. R01 refuses every update and delete, so what is
 * here is what happened.
 */
export function auditRoutes() {
  const r = Router();

  r.use(needsModule('M03'), withScope('audit_events'));

  r.get('/', authorize('access', 'read'), async (req, res, next) => {
    try {
      const limit = Math.min(500, Math.max(1, parseInt(req.query.limit, 10) || 100));
      const filter = {};
      for (const k of ['action', 'entity', 'entity_ref', 'actor_id', 'release']) {
        if (req.query[k] !== undefined) filter[k] = req.query[k];
      }
      const { rows, total } = await req.db.find(req.collection, req.scoped(filter), {
        sort: { at: -1 }, limit,
      });
      res.json({ rows: rows.map((x) => req.redact(x)), total, limit });
    } catch (e) { next(e); }
  });

  /** Everything that happened to one record, oldest first. The question
   *  somebody actually asks: what happened to this case. */
  r.get('/:entity/:ref', authorize('access', 'read'), async (req, res, next) => {
    try {
      const { rows } = await req.db.find(req.collection, req.scoped({
        entity: req.params.entity, entity_ref: req.params.ref,
      }), { sort: { at: 1 }, limit: 500 });
      res.json({
        entity: req.params.entity,
        ref: req.params.ref,
        events: rows.map((x) => req.redact(x)),
      });
    } catch (e) { next(e); }
  });

  return r;
}
