// Access a person has beyond their role.
//
// The grid in the spine says what a role may do, and that is the floor: it
// is the same for every Accounts login, which is what makes it possible to
// reason about who can see a patient's name. But real work has exceptions —
// one planner who also handles stock, one partner manager who needs to read
// invoices for a month — and a portal with no way to say that gets a shared
// login instead, which is worse than any exception.
//
// So a grant raises one person's access to one module. Five rules hold:
//
//   1. A grant only ever raises. It cannot take away what the role gives,
//      so reading the grid still tells you the minimum anybody has.
//   2. A grant reaches view or edit, never approve and never delete. The
//      acts that carry medicolegal or money weight stay with the role that
//      is accountable for them — a grant can never seal a plan, judge a
//      set, or delete a record.
//   3. Nobody may grant above their own level in that area. You cannot hand
//      out what you do not hold.
//   4. Nothing in the access area may be granted. Otherwise the first grant
//      is "let me grant myself the rest", and the whole thing is decoration.
//   5. Nobody grants to themselves, whatever their level.
//
// Every grant carries a written reason and is recorded. Who widened whose
// access, when and why, is exactly the question an auditor asks.

import {
  ACCESS, ACCESS_GRID, AREAS, MODULES, MODULE_COLLECTION, byKey, moduleByKey,
  NOT_IN_MENU,
} from '../constants.js';
import { scopedQuery, isDenied } from './scope.js';

const CODES = {
  NO_ACCESS: 'NO_ACCESS',
  NOT_GRANTABLE: 'NOT_GRANTABLE',
  ABOVE_GRANTER: 'ABOVE_GRANTER',
  SELF_GRANT: 'SELF_GRANT',
  OUT_OF_SCOPE: 'OUT_OF_SCOPE',
};

const deny = (code, reason) => ({ ok: false, code, reason });
const allow = (extra = {}) => ({ ok: true, ...extra });

/** The two levels a grant can carry, and what they mean against the grid. */
export const GRANT_LEVELS = { view: ACCESS.READ, edit: ACCESS.WRITE };

/** The area a module belongs to. */
export const areaOf = (moduleKey) => moduleByKey[moduleKey]?.area ?? null;

/**
 * What this person holds for one module: the role's level for the module's
 * area, raised by any grant they carry for that module.
 *
 * Returns the level and where it came from, because "why can she see this?"
 * is a question somebody will ask and the answer should not require reading
 * the code.
 */
/**
 * Is this module one the role has no use for?
 *
 * Its own predicate so that the menu and the routes ask the same question of
 * the same list. `levelFor` uses it to leave the module out of the menu and
 * `needsModule` uses it to refuse the routes, which is what keeps a hidden
 * screen from quietly still working.
 */
export function notThisRoles(role, moduleKey) {
  return (NOT_IN_MENU[role] ?? []).includes(moduleKey);
}

export function levelFor(user, moduleKey) {
  const area = areaOf(moduleKey);
  if (!area) return { level: ACCESS.NONE, from: 'unknown module' };

  const fromRole = ACCESS_GRID[user?.role]?.[area] ?? ACCESS.NONE;

  const grant = (user?.grants ?? []).find((g) => g.module === moduleKey);
  const fromGrant = grant ? (GRANT_LEVELS[grant.level] ?? ACCESS.NONE) : ACCESS.NONE;

  // Applied after the role and after the grant, and it only subtracts. A
  // module a role has no use for is gone from the menu and refused by the
  // API together, so the two can never disagree about what exists.
  //
  // An explicit grant is deliberately not a way around it: if somebody
  // actually needs that screen, the honest fix is to take it off this list
  // with a reason, not to hand out a grant that contradicts it.
  if (notThisRoles(user?.role, moduleKey)) {
    return { level: ACCESS.NONE, from: 'not this role\'s screen' };
  }

  if (fromGrant > fromRole) {
    return { level: fromGrant, from: 'grant', grant };
  }
  return { level: fromRole, from: 'role' };
}

/**
 * May this person be given this level on this module, by this granter?
 *
 * The five rules above, in order, each with the sentence it refuses with.
 */
export function canGrantModule(granter, target, moduleKey, level) {
  if (!granter?.role) return deny(CODES.NO_ACCESS, 'Not signed in.');

  const module = moduleByKey[moduleKey];
  if (!module) return deny(CODES.NOT_GRANTABLE, `There is no module called ${moduleKey}.`);

  const want = GRANT_LEVELS[level];
  if (want === undefined) {
    return deny(CODES.NOT_GRANTABLE, 'A grant is either view or edit. Nothing else is granted.');
  }

  // Rule 5, first: a self-grant is the one that makes every other rule moot.
  if (target?.id && String(target.id) === String(granter.id)) {
    return deny(CODES.SELF_GRANT, 'Nobody widens their own access. Ask somebody above you.');
  }

  // Rule 4.
  if (module.area === 'access') {
    return deny(
      CODES.NOT_GRANTABLE,
      'Access itself is not granted. Who may use this portal is the role\'s business, not a grant\'s.',
    );
  }

  // Rule 3.
  const granterHolds = ACCESS_GRID[granter.role]?.[module.area] ?? ACCESS.NONE;
  if (granterHolds < want) {
    const name = byKey[granter.role]?.name ?? granter.role;
    return deny(
      CODES.ABOVE_GRANTER,
      `${name} does not hold ${level} on ${module.name} and so cannot give it.`,
    );
  }

  // Rule 1, stated rather than enforced: a grant at or below what the role
  // already gives changes nothing, and saying so is kinder than a silent
  // no-op that leaves somebody believing they fixed a problem.
  const theirRole = ACCESS_GRID[target?.role]?.[module.area] ?? ACCESS.NONE;
  if (theirRole >= want) {
    const name = byKey[target?.role]?.name ?? target?.role;
    return deny(
      CODES.NOT_GRANTABLE,
      `${name} already has ${level === 'view' ? 'at least view' : 'edit'} on ${module.name} from the role. Nothing to grant.`,
    );
  }

  // Access has two axes. The grant raises the capability; scope decides
  // which records are this person's at all. If their scope never reaches
  // this module's records, the grant would hand them a screen that answers
  // "not found" to everything — so say that instead of granting nothing.
  const collection = MODULE_COLLECTION[moduleKey];
  if (collection && target && isDenied(scopedQuery(target, collection, {}))) {
    const name = byKey[target.role]?.name ?? target.role;
    return deny(
      CODES.OUT_OF_SCOPE,
      `${name} is outside ${module.name} altogether, so this would give nothing. `
      + 'A role whose work never touches these records needs a different role, not a grant.',
    );
  }

  return allow({ area: module.area });
}

/** Everything a person can reach, module by module, and why. For the screen
 *  that answers "what can this person actually do?". */
export function accessOf(user) {
  return MODULES.map((m) => {
    const { level, from } = levelFor(user, m.key);
    return { module: m.key, name: m.name, area: m.area, level, from };
  });
}

/** The grid itself, as rows a screen can draw: every role against every
 *  module. Derived from the area grid, because the area grid is still the
 *  thing being enforced and two sources would drift. */
export function matrix() {
  return Object.keys(ACCESS_GRID).map((role) => ({
    role,
    name: byKey[role]?.name ?? role,
    modules: Object.fromEntries(
      MODULES.map((m) => [m.key, ACCESS_GRID[role][m.area] ?? ACCESS.NONE]),
    ),
  }));
}

export { AREAS };
