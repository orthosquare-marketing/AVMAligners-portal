// The home screen.
//
// Decided 03-12-2026: one dashboard per role, and anything needing that
// person's action sits at the very top of it.
//
// Three rules hold this file together, and they are the reason it is one
// route rather than eleven.
//
// **Every figure is counted, never kept.** There is no totals collection and
// nothing to go stale: each tile is a count over rows that exist right now.
// The portal's own rule, applied to the screen most tempted to break it.
//
// **A block the role may not read is not sent.** Not greyed out, not zeroed —
// absent, so that nothing here can become a way to learn a number through a
// screen that would refuse the records behind it. The check is `can()`, the
// same function every route uses, so a dashboard cannot drift from the
// access grid.
//
// **Scope still applies.** Counts go through the same scope rules as the
// records, so a sales member's home counts their own leads and a partner's
// counts their own cases. One route, eleven dashboards, because the rules do
// the dividing rather than eleven files repeating them.

import { Router } from 'express';

import { can, scopedQuery, isDenied } from '@avm/core';

/** Start of today, in the portal's own clock. */
const dayStart = () => {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d;
};

const since = (days) => new Date(Date.now() - days * 24 * 60 * 60 * 1000);

export function homeRoutes() {
  const r = Router();

  r.get('/', async (req, res, next) => {
    try {
      if (!req.user) return res.status(401).json({ error: 'Not signed in.' });
      const u = req.user;
      const mayRead = (area) => can(u, area, 'read').ok;

      // One scope per collection rather than one for the whole screen: a
      // home screen spans books, and each count has to be narrowed by the
      // rule for the book it comes from. A collection this role's scope
      // cannot reach returns null, and the caller leaves that piece out —
      // the same answer the records themselves would give.
      const scope = (collection, filter = {}) => {
        const q = scopedQuery(u, collection, filter);
        return isDenied(q) ? null : q;
      };
      const count = async (collection, filter = {}) => {
        const q = scope(collection, filter);
        if (!q) return null;
        const { rows } = await req.db.find(collection, q, { limit: 2000 });
        return rows.length;
      };
      const rowsOf = async (collection, filter, opts) => {
        const q = scope(collection, filter);
        if (!q) return [];
        return (await req.db.find(collection, q, opts)).rows;
      };

      const tiles = [];
      const blocks = [];
      // Everything this person is holding up. It goes first because that is
      // the decision of 03-12-2026, and because a dashboard whose top line
      // is a vanity number teaches people not to read the top line.
      const waiting = [];

      // ---- access -------------------------------------------------------
      if (mayRead('access')) {
        const users = (await req.db.find('users', {}, { limit: 2000 })).rows;
        const live = users.filter((x) => x.state !== 'disabled');
        const staff = live.filter((x) => !x.partner_id && !x.dentist_id).length;

        tiles.push({
          key: 'logins',
          value: live.length,
          // Counted from the rows, so it cannot disagree with the list.
          note: { staff, outside: live.length - staff },
        });

        // "Signed in now" is not a thing this portal knows: it issues
        // refresh tokens but records no last-seen, so anything called "now"
        // would be a guess dressed as a count. Signed in today is a fact,
        // taken from the audit trail, which already holds every sign-in.
        const today = dayStart();
        const events = (await req.db.find('audit_events', { at: { $gte: today } }, { limit: 2000 })).rows;
        const signedIn = new Set(
          events.filter((e) => e.action === 'sign_in').map((e) => e.actor_id),
        );
        tiles.push({ key: 'signedInToday', value: signedIn.size });
        tiles.push({
          key: 'failedToday',
          value: events.filter((e) => e.action === 'sign_in.failed').length,
          tone: 'warn',
        });

        const neverUsed = live.filter((x) => x.state === 'invited').length;
        if (neverUsed) {
          waiting.push({ key: 'invitesUnused', count: neverUsed, module: 'M01' });
        }

        blocks.push({
          key: 'recentAccess',
          rows: (await req.db.find(
            'audit_events',
            {
              entity: { $in: ['user', 'role'] },
              action: { $nin: ['sign_in', 'sign_in.failed', 'sign_out'] },
            },
            { limit: 6, sort: { at: -1 } },
          )).rows.map((e) => ({
            at: e.at, action: e.action, who: e.actor_name ?? null, what: e.entity_ref ?? null,
          })),
        });
      }

      // ---- partners -----------------------------------------------------
      if (mayRead('partners')) {
        const proposed = await count('partners', { state: 'proposed' });
        const onboarding = await count('partners', { state: 'in_onboarding' });
        const live = await count('partners', { state: 'live' });

        tiles.push({ key: 'partnersLive', value: live });
        if (proposed) waiting.push({ key: 'partnersToMakeLive', count: proposed, module: 'M08' });
        if (onboarding) tiles.push({ key: 'partnersOnboarding', value: onboarding });

        // A partner with no case in thirty days is the quiet failure this
        // portal is least likely to notice on its own.
        if (mayRead('cases')) {
          const recent = new Set(
            (await rowsOf('cases', { created_at: { $gte: since(30) } }, { limit: 2000 }))
              .map((c) => String(c.partner_id)),
          );
          const quiet = (await rowsOf('partners', { state: 'live' }, { limit: 2000 }))
            .filter((p) => !recent.has(String(p._id)));
          if (quiet.length) {
            blocks.push({
              key: 'quietPartners',
              rows: quiet.slice(0, 6).map((p) => ({ ref: p.ref, name: p.name })),
              more: Math.max(0, quiet.length - 6),
            });
          }
        }
      }

      // ---- dentists, which live in the cases area ------------------------
      if (mayRead('cases')) {
        const proposed = await count('dentists', { state: 'proposed' });
        if (proposed) waiting.push({ key: 'dentistsToApprove', count: proposed, module: 'M04' });

        const escalated = (await rowsOf('dentists', { escalated_at: { $ne: null } }, { limit: 200 }))
          .filter((d) => d.state === 'proposed');
        if (escalated.length) {
          waiting.push({ key: 'escalations', count: escalated.length, module: 'M04', tone: 'warn' });
        }

        tiles.push({ key: 'activeDentists', value: await count('dentists', { state: 'active' }) });
        tiles.push({ key: 'casesThisMonth', value: await count('cases', { created_at: { $gte: since(30) } }) });
      }

      // ---- leads ---------------------------------------------------------
      if (mayRead('leads')) {
        const unassigned = await count('leads', { state: 'new', owner_id: null });
        if (unassigned) waiting.push({ key: 'leadsUnassigned', count: unassigned, module: 'M07' });
        tiles.push({ key: 'leadsOpen', value: await count('leads', { state: { $nin: ['won', 'lost'] } }) });
      }

      res.json({
        role: u.role,
        on: new Date(),
        waiting,
        tiles,
        blocks,
      });
    } catch (e) { next(e); }
  });

  return r;
}
