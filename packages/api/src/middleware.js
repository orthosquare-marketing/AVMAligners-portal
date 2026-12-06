// The four steps, as middleware.
//
// Every route in this portal does the same four things in the same order:
//
//   1. may they            — a capability against an area
//   2. which records       — scope, inside the query
//   3. the change          — a lifecycle move with its guards
//   4. what goes back      — redacted for this reader
//
// CLAUDE.md states the rule as authenticate → requirePermission → ownership
// scope in the query, with out-of-scope records returning 404. These are that
// rule, made into three functions a route cannot forget to call, because the
// route has nothing to query with until step 2 has run.

import {
  can, scopedQuery, moduleReady, isDenied, moduleByKey, notThisRoles,
  OUT_OF_PHASE, PHASE,
} from '@avm/core';

/**
 * Step 1. Refuses with the rule's own sentence, so what the user reads is
 * what the rule says and not a second wording invented in the route.
 */
export const authorize = (area, verb) => (req, res, next) => {
  if (!req.user) return res.status(401).json({ error: 'Not signed in.' });
  // req.module is set by needsModule, which every router calls before this.
  // A grant is per module, so the rule needs to know which module it is
  // being asked about; without one it sees the role alone, which is the
  // floor and never more.
  const r = can(req.user, area, verb, req.module);
  if (!r.ok) return res.status(403).json({ error: r.reason, code: r.code });
  next();
};

/**
 * Step 1, for a move along a lifecycle.
 *
 * A record walks through the business, and the people who move it along are
 * rarely the people who own its book. A case is created by a partner, planned
 * by a planner, approved by an orthodontist, taken by production, sent by
 * dispatch and closed by an admin — and only the first two hold write in the
 * Cases book. Asking every one of them for that write meant a case could
 * never leave the planner's hands, and a batch could not be closed by the
 * inspector the lifecycle names as its closer.
 *
 * So for a state move the lifecycle is the authority on who, and it is the
 * only place that says so. This asks for read on the record's own book, which
 * is the claim that the person has business with these records at all; scope
 * then decides which of them, and the lifecycle's `by` list decides whether
 * this person may make this move, refusing with its own sentence.
 *
 * It applies to a state move and to nothing else. Editing a record's fields
 * is still a write in that record's book, as CLAUDE.md says.
 */
export const authorizeMove = (area) => (req, res, next) => {
  if (!req.user) return res.status(401).json({ error: 'Not signed in.' });
  const r = can(req.user, area, 'read', req.module);
  if (!r.ok) return res.status(403).json({ error: r.reason, code: r.code });
  next();
};

/**
 * A module in the plan but not in the code. The partner gets a named gap with
 * its phase, not a page that looks broken.
 */
export const needsModule = (key) => (req, res, next) => {
  const r = moduleReady(key);
  if (!r.ok) return res.status(501).json({ error: r.reason, code: r.code });

  // Built and tested, and deliberately switched off for this phase. The
  // sentence says which, because a module held back by a decision must never
  // read like a module that is broken — otherwise somebody spends an
  // afternoon hunting a fault that is a plan.
  //
  // The list is held on the app rather than read from the spine directly, so
  // that the held-back modules' own tests can still run them in full. Their
  // code is not going anywhere; phase 2 is this list getting shorter.
  const held = req.app?.locals?.outOfPhase ?? OUT_OF_PHASE.modules;
  if (held.includes(key)) {
    const name = moduleByKey[key]?.name ?? key;
    return res.status(503).json({
      error: `${name} is built but is not part of phase ${PHASE}. It is switched on when that changes.`,
      code: 'OUT_OF_PHASE',
    });
  }

  // A screen this role has no use for. Refused here rather than left to the
  // area letter, because the grid is per area and this is per module — and
  // refused as absent rather than forbidden, like anything else that is not
  // this person's: 403 would confirm the screen exists for somebody.
  if (req.user && notThisRoles(req.user.role, key)) {
    return res.status(404).json({ error: 'Not found.' });
  }

  req.module = key;
  next();
};

/**
 * Step 2. Attaches req.scoped(filter), which is the only way a route is
 * meant to build a query. Scope goes on last, so a filter arriving in the
 * query string cannot widen it.
 */
export const withScope = (collection) => (req, res, next) => {
  // Not signed in is a different answer from signed in with no business here.
  // Telling an anonymous caller "not found" would have them hunting for a
  // typo in the URL when what they need is to sign in.
  if (!req.user) return res.status(401).json({ error: 'Not signed in.' });

  const probe = scopedQuery(req.user, collection, {});
  if (isDenied(probe)) {
    // Not "forbidden": as far as this user is concerned there is nothing here
    // to be forbidden from. Saying 403 would confirm the collection exists.
    return res.status(404).json({ error: 'Not found.' });
  }
  req.collection = collection;
  req.scoped = (filter = {}) => scopedQuery(req.user, collection, filter);

  // The same thing for a second collection, where a route legitimately has to
  // reach one: the aligner credit screens are keyed on a partner reference,
  // so they look the partner up before they can count its block.
  //
  // It exists so that such a lookup still goes through scope rather than
  // around it. A route that reached for `req.db.findOne('partners', {ref})`
  // directly would answer for any partner's account to anybody the grid lets
  // into money, which is the one mistake scope is here to make impossible.
  // Deliberately not a way to widen scope: it is the same function with the
  // same user, only told a different collection, and a collection that user's
  // scope does not reach comes back matching nothing.
  req.scopedFor = (other, filter = {}) => scopedQuery(req.user, other, filter);
  next();
};

/**
 * Out of scope reads as absent. A record that exists but is not this user's
 * must not answer differently from one that does not exist, or the difference
 * itself tells them it exists.
 */
export function notYours(res) {
  return res.status(404).json({ error: 'Not found.' });
}

/**
 * Who the caller is, for the rules and for the audit trail. The claims the
 * token carries are a role, a level and a scope — never a list of what the
 * user may do. A permission list inside a token is a copy of the rules that
 * goes stale the moment the rules change, and it cannot be withdrawn until
 * the token expires.
 *
 * Grants are the same argument taken to its conclusion: they are read from
 * the record on every request, in app.js, not carried here. That is also
 * what makes turning a login off take effect now rather than at the end of
 * the token's life.
 */
export function userFromClaims(c) {
  return {
    id: c.sub,
    name: c.name,
    email: c.email,
    role: c.role,
    level: c.level,
    partner_id: c.partner_id ?? null,
    dentist_id: c.dentist_id ?? null,
    // A second seat is read from the record on every request, like the role
    // and the grants, so taking it away takes effect at once rather than at
    // the next sign-in. The claim is only a starting value.
    second_seat: c.second_seat ?? null,
    territories: c.territories ?? [],
    stations: c.stations ?? [],
  };
}
