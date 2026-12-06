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
import { noticesOnAudit } from './raise.js';
import { noticeChannels } from './notices.js';
import { userFromClaims } from './middleware.js';
import { viewAs, viewableRoles, seatFor, seatsFor } from '@avm/core';
import { meta, metaForUser } from './meta.js';

/**
 * Somebody who holds this role, for a role view to stand in (04-12-2026).
 *
 * The first active holder, which is stable enough for the purpose: the point
 * is to see a real book arranged the way the role sees it, not to see one
 * particular person's. Returns nothing where no one holds the role, where the
 * store cannot be asked, or for a role that sees the whole book anyway — in
 * each of those the view falls back to the role's bare floor.
 *
 * Deliberately not cached. A login made a minute ago should make the view
 * work, and this is one indexed read on a request that only the Super Admin
 * can make.
 */
async function holderOf(store, roleKey) {
  if (!roleKey) return null;
  try {
    const who = await store.findOne('users', { role: roleKey, state: 'active' });
    if (!who) return null;
    return {
      id: String(who._id),
      name: who.name,
      partner_id: who.partner_id ?? null,
      dentist_id: who.dentist_id ?? null,
      territories: who.territories ?? [],
      stations: who.stations ?? [],
    };
  } catch {
    return null;
  }
}

export function createApi({
  store,
  release = process.env.RELEASE ?? 'dev',
  files = memoryFiles(),            // where the bytes go; see files.js
  // How money comes in. Absent on a deployment with no keys, and the
  // two routes that need it answer 503 saying so rather than failing
  // halfway through taking a payment.
  razorpay = null,
  // How a paper gets signed. Absent without keys, and the routes say so.
  leegality = null,
  // How a person is told. The bell needs no account and so is on
  // everywhere, including in the tests and the dev portal; email and
  // WhatsApp are off until there are credentials, and a notice still lands
  // in the bell with the portal saying plainly that it went no further.
  // Pass `null` to switch the whole thing off, which only a test wanting to
  // count database writes should ever want.
  notices = undefined,
  verifyToken,                      // (token) => claims, or null
  webRoot = null,                   // the built front end, if there is one
  // Modules built but held back from this phase. Defaults to the spine's own
  // list; a test for one of those modules passes [] so it can still exercise
  // the thing in full. Nothing here is deleted, so phase 2 is this list
  // getting shorter and no code moving.
  outOfPhase = OUT_OF_PHASE.modules,
} = {}) {
  const app = express();
  const tell = notices === undefined ? noticeChannels({ db: store }) : notices;
  app.locals.outOfPhase = outOfPhase;
  app.locals.notices = tell;
  app.locals.razorpay = razorpay;
  app.locals.leegality = leegality;
  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use(helmet({ contentSecurityPolicy: false }));
  // The bytes as received, kept only for the one route that has to verify a
  // signature over them. A body that has been parsed and re-serialised is a
  // different sequence of bytes — different key order, different spacing —
  // so an HMAC over the parsed object would never match and the check would
  // look broken to whoever came next. Kept for that path alone rather than
  // every request, so nothing else holds a second reference to a body.
  app.use(express.json({
    limit: '2mb',
    verify: (req, res, buf) => {
      if (req.url.startsWith('/api/payments/razorpay/webhook')) req.rawBody = buf;
      // Leegality verifies from a field in the parsed body rather than over
      // the raw bytes, so it needs nothing here. Named anyway, because the
      // next person looking for "where is the webhook raw body kept" should
      // find the answer for both and not assume one was forgotten.
    },
  }));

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
      // Almost always the person on the request. `details.actor` is for the
      // one caller that has none — a payment gateway posting a webhook —
      // where "anonymous" would be true but useless, and naming whichever
      // colleague last touched the invoice would be a lie.
      const who = details.actor ?? req.real_user ?? req.user;
      await store.audit({
        at: new Date(),
        action, entity,
        entity_ref: id ? String(id) : undefined,
        entity_id: details.entity_id ? String(details.entity_id) : undefined,
        before: details.before,
        after: details.after,
        reason: details.reason,
        // The real person, never the role being looked through. Nothing can
        // be written from inside a role view, so this should never differ —
        // and an audit trail is exactly the wrong place to rely on "should".
        actor_id: who?.id ?? 'anonymous',
        actor_role: who?.role ?? 'none',
        // The seat they signed in under, where it differs from the seat that
        // acted. Null on every ordinary login, which is almost all of them.
        actor_signed_in_as: req.seat?.second ? req.seat.signed_in_as : null,
        actor_name: who?.name,
        created_by: who?.id ?? 'anonymous',
        ip: req.headers['x-forwarded-for']?.split(',')[0]?.trim() || req.ip,
        release,
      });
    };

    // Every state move already writes an audit event, so the notices hang
    // off the audit trail rather than off nineteen hand-edited routes — and
    // a route added next month is covered without anybody remembering to
    // cover it. A notice is a consequence of something recorded, so raising
    // it from the place that records is also the honest order: nothing is
    // announced that is not in the register.
    //
    // Wrapped only when there are channels to send down. Nothing here can
    // fail the request it is attached to: the move has already happened.
    if (tell) {
      req.audit = noticesOnAudit({
        audit: req.audit,
        db: store,
        channels: tell,
        actor: req.real_user ?? req.user,
        onError: (e) => console.error('notice:', e.message),
      });
    }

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
        // And the second seat, for the same reason: a seat taken away should
        // be gone on the next request, not at the next sign-in.
        req.user.second_seat = live.second_seat ?? null;
        req.user.partner_id = live.partner_id ?? req.user.partner_id ?? null;
        req.user.dentist_id = live.dentist_id ?? req.user.dentist_id ?? null;
      }
    } catch {
      // The rules then see the role alone, which is the floor and never more.
    }

    // Which seat they are sitting in (06-12-2026). One login can hold two —
    // a treating dentist who also buys from us — and the seat **replaces**
    // the role for the whole request. That is the whole mechanism: every rule
    // downstream reads req.user.role and sees exactly one role, so there is
    // no place in the portal where the two seats' powers are added together,
    // because no code can ask for that.
    //
    // Done here for the same reason the role view is: no route has to
    // remember to ask, because none of them can tell.
    const askedSeat = req.get('x-seat');
    const seat = seatFor(req.user, askedSeat);
    if (!seat.ok) return res.status(403).json({ error: seat.reason, code: seat.code });
    // Kept whole so the trail can say which seat acted — the same person
    // approving a plan as the treating dentist and ordering trays as the
    // partner are different acts and must not read as one.
    // Worked out and kept here, while req.user.role is still the seat they
    // signed in under. Asking afterwards would ask the wrong question: in the
    // second seat, req.user reads as role 'dentist' with second_seat
    // 'dentist', which is unsound, so the list would come back with one seat
    // and the switch would disappear exactly when somebody needs it to get
    // back. The honest fix is to not ask twice.
    req.seat = {
      signed_in_as: req.user.role,
      acting_as: seat.role,
      second: seat.second,
      holds: seatsFor(req.user),
    };
    req.user.role = seat.role;

    // Viewing as a role (03-12-2026). The real user is kept, and req.user —
    // the one every rule in the portal reads — becomes the role's floor.
    // Doing it here rather than in each route is the point: there is no rule
    // that has to remember to ask, because none of them can tell.
    //
    // The read-only promise is kept in one line below and not in nineteen
    // screens: while a view is on, anything that is not a GET is refused
    // before it reaches a route. Nothing he presses can act in anybody's
    // name, including his own, because the surest way to keep that promise
    // is to make writing impossible rather than to make it careful.
    const wants = req.get('x-view-as');
    if (wants) {
      // Whose book to show. A role scoped to one person has nothing to show
      // until somebody is standing in it, so one holder is picked and the
      // banner names them. Reading only: the refusal below is what keeps that
      // true, and it is two lines further down rather than two files away.
      const v = viewAs(req.user, wants, await holderOf(store, wants));
      if (!v.ok) return res.status(403).json({ error: v.reason, code: v.code });

      // Leaving or changing the view is itself a POST, and it is the one
      // that has to get through — otherwise switching from one role to
      // another depends on the front end remembering to drop the header,
      // which is a promise kept in the wrong place.
      const aboutTheViewItself = req.path === '/api/view-as';
      if (!aboutTheViewItself && req.method !== 'GET' && req.method !== 'HEAD') {
        return res.status(403).json({
          error: `You are viewing the portal as ${v.login.name}. Nothing can be changed from inside a role view — leave it first.`,
          code: 'VIEWING_AS',
        });
      }

      req.real_user = req.user;
      req.user = v.user;
      req.viewing_as = v.login;
      req.standing_in = v.standingIn;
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
  //
  // Inside a role view this is the whole trick: the menu comes out of the
  // same function, fed the role's floor, so what he sees is what that role
  // sees — not a copy of the menu with items hidden, which would be a second
  // thing to keep in step with the first.
  app.get('/api/me', (req, res) => {
    if (!req.user) return res.status(401).json({ error: 'Not signed in.' });
    const body = metaForUser(req.user, { release, outOfPhase });

    // The seats this login holds, and the one it is sitting in. Sent only
    // where there is more than one, so an ordinary login's answer is
    // unchanged and the switch is drawn only for the people who have one.
    //
    // The menu above already belongs to the acting seat, because the seat
    // replaced the role before any of this ran. That is why switching needs
    // no second menu kept in step with the first.
    if (req.seat && req.seat.holds.length > 1) {
      body.seats = { holds: req.seat.holds, acting_as: req.seat.acting_as };
    }

    // What this deployment is wired to, so a screen can disable a control
    // the server would refuse and say why beside it.
    //
    // Added 07-12-2026. Without it the partner's Pay button opened a window
    // onto a 503 and the papers stage offered a Send that could not send:
    // both are the "a control the server would refuse is disabled with the
    // reason beside it" rule, and neither screen had any way to know. It
    // says only whether a gateway is set up — never a key, a mode or an
    // account name.
    body.setup = {
      signing: Boolean(app.locals.leegality?.configured?.()),
      payments: Boolean(app.locals.razorpay?.configured?.()),
    };

    if (req.viewing_as) {
      body.viewing_as = {
        role: req.viewing_as.key,
        name: req.viewing_as.name,
        // True where this role's records are scoped to one person, so the
        // screen can say whose book it is showing — or, where nobody holds
        // the role, why there is no book to show.
        personal: req.viewing_as.scope !== 'all',
        // Whose records are on the screen. Named rather than implied: a
        // screenshot of somebody's own patients must say whose they are.
        standing_in: req.standing_in ? { name: req.standing_in.name } : null,
        // Who is really looking. The banner says both, because a screenshot
        // of this taken out of context must not read as that person's own.
        really: { id: req.real_user.id, name: req.real_user.name, role: req.real_user.role },
      };
    }
    res.json(body);
  });

  // The roles he may look through, and the record that he did.
  //
  // The portal is told a view has begun so that it can be written down. The
  // view itself rides on a header, so this cannot be the thing that enforces
  // it — a header sent without calling this would still be read-only, and
  // would still show him only what he can already read as Super Admin. What
  // it buys is the trail: the decision of 03-12-2026 says every use goes in
  // the audit, and this is where that is kept.
  app.get('/api/view-as', async (req, res) => {
    if (!req.user) return res.status(401).json({ error: 'Not signed in.' });
    const who = req.real_user ?? req.user;
    if (who.role !== 'super_admin') {
      return res.status(403).json({
        error: 'Only the Super Admin can view the portal as another role.',
        code: 'NO_ACCESS',
      });
    }
    // Which roles anybody actually holds. The picker says so against the ones
    // nobody does, because "Treating Dentist" that opens onto empty screens
    // is a worse answer than "Treating Dentist — nobody holds this yet".
    let taken = new Set();
    try {
      // Every active login, not a page of them: one role missing from this
      // set is a role wrongly labelled as held by nobody.
      const live = await store.find('users', { state: 'active' }, { limit: 5000 });
      taken = new Set(live.rows.map((u) => u.role));
    } catch {
      // Then nothing is marked, which understates rather than misleads.
    }
    res.json({
      roles: viewableRoles().map((r) => ({ ...r, held: taken.has(r.key) })),
    });
  });

  app.post('/api/view-as', async (req, res) => {
    if (!req.user) return res.status(401).json({ error: 'Not signed in.' });
    // req.user is already the shadow inside a view, so the real one is asked.
    const who = req.real_user ?? req.user;
    const v = viewAs(who, req.body?.role);
    if (!v.ok) return res.status(403).json({ error: v.reason, code: v.code });

    await req.audit('session.view_as', 'role', v.login.key);
    res.json({ role: v.login.key, name: v.login.name, personal: v.personal });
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
