// The app.
//
// One Express app, not eleven services. The architecture document described
// eleven, each with its own database and its own deploy; the working portal
// this is modelled on runs one app with a module list, and absorbed growth
// from 17 modules to 23 without a rebuild. One app also means one place to
// put the four steps, one audit path and one deploy for a marketing team to
// look after — which is the deciding argument at this size.
//
// The API serves the built front end too, so there is one origin, no CORS
// to configure and nothing to keep in step between two deploys.

import express from 'express';
import helmet from 'helmet';
import path from 'node:path';
import { createHash } from 'node:crypto';

import { redact, OUT_OF_PHASE } from '@avm/core';
import { memoryFiles } from './files.js';
import { userFromClaims } from './middleware.js';
import { meta, metaForUser } from './meta.js';

export function createApi({
  store,
  release = process.env.RELEASE ?? 'dev',
  files = memoryFiles(),            // where the bytes go; see files.js
  verifyToken,                      // (token) => claims, or null
  webRoot = null,                   // the built front end, if there is one
  // Modules built but held back from this phase. Defaults to the spine's own
  // list; a test for one of those modules passes [] so it can still exercise
  // the thing in full. Nothing here is deleted, so phase 2 is this list
  // getting shorter and no code moving.
  outOfPhase = OUT_OF_PHASE.modules,
} = {}) {
  const app = express();
  app.locals.outOfPhase = outOfPhase;
  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use(helmet({ contentSecurityPolicy: false }));
  app.use(express.json({ limit: '2mb' }));

  // --- what every request carries -----------------------------------------

  app.use((req, res, next) => {
    req.db = store;
    req.files = files;
    req.release = release;
    next();
  });

  // --- the audit trail ----------------------------------------------------
  // On every request, before any route. A route cannot choose not to have it,
  // and because it is attached here there is one implementation rather than
  // one per service.
  //
  // It is awaited, not fired and forgotten. The old version did not block or
  // fail the request, which is the right call for a metrics ping and the
  // wrong one for a device record: an audit event that silently failed to
  // write leaves an approval with no trace of who made it, and ISO 13485
  // 4.2.5 does not have a clause for "we tried".

  app.use((req, res, next) => {
    req.audit = async (action, entity, id, details = {}) => {
      if (!store.audit) return;
      await store.audit({
        at: new Date(),
        action, entity,
        entity_ref: id ? String(id) : undefined,
        entity_id: details.entity_id ? String(details.entity_id) : undefined,
        before: details.before,
        after: details.after,
        reason: details.reason,
        actor_id: req.user?.id ?? 'anonymous',
        actor_role: req.user?.role ?? 'none',
        actor_name: req.user?.name,
        created_by: req.user?.id ?? 'anonymous',
        ip: req.headers['x-forwarded-for']?.split(',')[0]?.trim() || req.ip,
        release,
      });
    };
    next();
  });

  // --- health and the spine ------------------------------------------------

  app.get('/api/health', (req, res) => res.json({
    status: 'ok',
    release,
    db: store.connected() ? 'up' : 'down',
    store: store.name,
  }));

  // Public. It describes the shape of the system, not anybody's data, and a
  // front end needs it before there is a session to authenticate.
  app.get('/api/meta', (req, res) => res.json(meta({ release, outOfPhase })));

  // --- who is asking ------------------------------------------------------

  app.use(async (req, res, next) => {
    const header = req.headers.authorization ?? '';
    const token = header.startsWith('Bearer ') ? header.slice(7) : null;
    if (!token || !verifyToken) return next();
    try {
      const claims = verifyToken(token);
      if (!claims) return next();
      req.user = userFromClaims(claims);
    } catch {
      return res.status(401).json({ error: 'Session expired. Please sign in again.' });
    }

    // The token says who they are. What they may do is read from the record,
    // every request, for two reasons that are really the same reason:
    //
    //   a grant must take effect at once, and must stop at once when it is
    //   taken back — a withdrawal that waits for a token to expire is not a
    //   withdrawal;
    //
    //   and a login that has been turned off must stop working now. Somebody
    //   deactivating an account is not asking for it to stop in fifteen
    //   minutes.
    //
    // One read per request, on a record this user already is.
    try {
      const live = await store.findOne('users', { _id: req.user.id });
      if (live) {
        if (live.state !== 'active' && live.state !== 'invited') {
          return res.status(401).json({ error: 'This login has been turned off.' });
        }
        req.user.grants = live.grants ?? [];
        // The role on the record wins over the role in the token, so a role
        // change also takes effect at once rather than at the next sign-in.
        req.user.role = live.role ?? req.user.role;
      }
    } catch {
      // The rules then see the role alone, which is the floor and never more.
    }

    next();
  });

  // Routes call req.redact rather than importing redact themselves, so the
  // reader is always this request's own user and never a mistake.
  app.use((req, res, next) => {
    req.redact = (payload) => redact(req.user, payload);
    next();
  });

  // What this user may see of the spine, and the menu built from it.
  app.get('/api/me', (req, res) => {
    if (!req.user) return res.status(401).json({ error: 'Not signed in.' });
    res.json(metaForUser(req.user, { release, outOfPhase }));
  });

  app.mount = (fn) => { fn(app); return app; };

  // --- the front end ------------------------------------------------------
  // Mounted last, so an unknown /api path is a JSON 404 and anything else is
  // the single page app. A JSON 404 that returns an HTML page is a day lost
  // for whoever debugs it next.

  app.finish = () => {
    app.use('/api', (req, res) => res.status(404).json({ error: 'No such endpoint.' }));

    if (webRoot) {
      app.use(express.static(webRoot, { index: false, maxAge: '1h' }));
      app.get('*', (req, res) => res.sendFile(path.join(webRoot, 'index.html')));
    }

    // eslint-disable-next-line no-unused-vars
    app.use((err, req, res, next) => {
      if (err?.name === 'ZodError') {
        return res.status(400).json({
          error: 'Some of that is not right.',
          details: err.issues.map((i) => ({ field: i.path.join('.'), message: i.message })),
        });
      }
      if (err?.code === 'APPEND_ONLY') {
        return res.status(409).json({ error: err.message, code: err.code });
      }
      if (err?.code === 11000) {
        return res.status(409).json({ error: 'A record with these details already exists.' });
      }
      // The database refused the row because the request was short of
      // something, which is the caller's business and not a fault. Say which
      // fields, the way a failed zod check does.
      if (err?.name === 'ValidationError' && err.errors) {
        return res.status(400).json({
          error: 'Some of that is not right.',
          details: Object.entries(err.errors).map(([field, e]) => ({ field, message: e.message })),
        });
      }
      // A reference that cannot name anything. Not an error — nothing to find.
      if (err?.name === 'CastError') {
        return res.status(400).json({ error: 'That reference is not valid.' });
      }
      const status = err?.status ?? 500;
      if (status >= 500) console.error(err);
      res.status(status).json({
        error: status >= 500 ? 'Something went wrong.' : err.message,
      });
    });

    return app;
  };

  return app;
}

/**
 * A fingerprint of exactly what was approved, for R02.
 *
 * Keys are sorted, so the same plan always produces the same fingerprint
 * whatever order the fields arrived in. If a count or a setup changes after
 * approval, the fingerprint no longer matches and the approval is visibly
 * stale rather than quietly covering something it never saw.
 */
export function fingerprint(payload) {
  const stable = (v) => {
    if (Array.isArray(v)) return v.map(stable);
    if (v && typeof v === 'object' && !(v instanceof Date)) {
      return Object.keys(v).sort().reduce((o, k) => { o[k] = stable(v[k]); return o; }, {});
    }
    return v;
  };
  return createHash('sha256').update(JSON.stringify(stable(payload))).digest('hex');
}
