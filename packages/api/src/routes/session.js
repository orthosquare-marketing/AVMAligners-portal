// Sign in, refresh, sign out, change password.
//
// Nothing in here is scoped or redacted, because none of it returns anybody's
// records. It returns a session.

import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';

import {
  signIn, refreshSession, signOut,
  hashPassword, checkPassword, assertStrongPassword, signAccess,
} from '../auth.js';

const validate = (schema) => (req, res, next) => {
  const r = schema.safeParse(req.body);
  if (!r.success) return next(r.error);
  req.body = r.data;
  next();
};

export function sessionRoutes({ rateLimited = true } = {}) {
  const r = Router();

  // Thirty attempts a quarter of an hour from one address. The per-account
  // lockout is the real protection; this is what stops one machine working
  // through a list of addresses.
  const limiter = rateLimited
    ? rateLimit({
      windowMs: 15 * 60 * 1000,
      limit: parseInt(process.env.SIGN_IN_RATE_LIMIT ?? '30', 10),
      standardHeaders: true,
      legacyHeaders: false,
      message: { error: 'Too many attempts. Try again later.' },
    })
    : (req, res, next) => next();

  r.post('/sign-in',
    limiter,
    validate(z.object({ email: z.string().email(), password: z.string().min(1) })),
    async (req, res, next) => {
      try {
        const out = await signIn(req.db, req.body);
        if (!out.ok) {
          // A failed attempt is recorded against the account when there is
          // one. Somebody working through passwords on a real account is a
          // thing the audit trail should show.
          if (out.user) {
            await req.audit('sign_in.failed', 'user', out.user.email, {});
          }
          return res.status(401).json({ error: out.reason });
        }
        req.user = { id: String(out.user._id), role: out.user.role, name: out.user.name };
        await req.audit('sign_in', 'user', out.user.email, {});
        // Accepting an invitation is a state change on a user, and every
        // state change on a user is in the trail. It is written separately so
        // it reads as what it is rather than as an ordinary sign-in.
        if (out.accepted) {
          await req.audit('user.invited', 'user', out.user.email, {
            before: 'invited', after: 'active', reason: 'Signed in for the first time.',
          });
        }
        res.json({
          ...out.tokens,
          must_change_password: out.user.must_change_password === true,
        });
      } catch (e) { next(e); }
    });

  r.post('/refresh',
    validate(z.object({ refresh_token: z.string().min(20) })),
    async (req, res, next) => {
      try {
        const out = await refreshSession(req.db, req.body.refresh_token);
        if (!out.ok) return res.status(401).json({ error: out.reason });
        res.json(out.tokens);
      } catch (e) { next(e); }
    });

  r.post('/sign-out',
    validate(z.object({ refresh_token: z.string().min(20) })),
    async (req, res, next) => {
      try {
        await signOut(req.db, req.body.refresh_token);
        res.json({ ok: true });
      } catch (e) { next(e); }
    });

  // The one thing a session on a temporary password may do.
  r.post('/password',
    validate(z.object({ current: z.string().min(1), next: z.string().min(1) })),
    async (req, res, next) => {
      try {
        if (!req.user) return res.status(401).json({ error: 'Not signed in.' });

        const weak = assertStrongPassword(req.body.next);
        if (weak) return res.status(400).json({ error: weak });

        // Changing a password means checking the old one, so this is the
        // other place that asks for the hash.
        const user = await req.db.findOne('users', { _id: req.user.id }, { secret: true });
        if (!user) return res.status(401).json({ error: 'Not signed in.' });

        if (!(await checkPassword(req.body.current, user.password_hash))) {
          await req.audit('password.change_failed', 'user', user.email, {});
          return res.status(400).json({ error: 'The current password is incorrect.' });
        }
        if (req.body.current === req.body.next) {
          return res.status(400).json({ error: 'The new password must be different.' });
        }

        const updated = await req.db.update('users', { _id: user._id }, {
          password_hash: await hashPassword(req.body.next),
          must_change_password: false,
          updated_at: new Date(),
          updated_by: req.user.id,
        });

        // Every other session is ended. If the password was changed because
        // it had been seen by somebody, leaving their session alive defeats
        // the point of changing it.
        const sessions = await req.db.find('refresh_tokens',
          { user_id: String(user._id), revoked_at: null }, { limit: 500 });
        for (const s of sessions.rows) {
          await req.db.update('refresh_tokens', { token_hash: s.token_hash }, { revoked_at: new Date() });
        }

        // The audit event records that it happened. It never records either
        // password, or any part of one.
        await req.audit('password.changed', 'user', user.email, {});

        res.json({ ok: true, access_token: signAccess(updated) });
      } catch (e) { next(e); }
    });

  return r;
}
