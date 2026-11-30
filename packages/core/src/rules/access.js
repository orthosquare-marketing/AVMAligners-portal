// Access: may this user do this kind of thing in this area?
//
// Nothing here tests a role by name. The question is always a capability —
// "may this user approve in quality" — and the answer comes from the grid in
// constants.js. A new role is a new row there, and no code changes.

import { ACCESS, ACCESS_GRID, AREAS, RESERVED, byKey, moduleByKey } from '../constants.js';
import { allow, deny, CODES } from './result.js';

/** What a grant gives this user on this module, if anything. Capped at
 *  WRITE, and only counted for the module's own area, so a grant on a
 *  stock module cannot be read as access to money. */
const GRANT_LEVELS = { view: ACCESS.READ, edit: ACCESS.WRITE };

function grantedLevel(user, moduleKey, area) {
  if (moduleByKey[moduleKey]?.area !== area) return ACCESS.NONE;
  const g = (user.grants ?? []).find((x) => x.module === moduleKey);
  if (!g) return ACCESS.NONE;
  return Math.min(GRANT_LEVELS[g.level] ?? ACCESS.NONE, ACCESS.WRITE);
}

// What a verb needs.
const NEEDS = {
  read:    ACCESS.READ,
  create:  ACCESS.WRITE,
  update:  ACCESS.WRITE,
  approve: ACCESS.FULL,
};

/**
 * @param {{role: string, level?: number, grants?: Array}} user
 * @param {string} area  one of AREAS
 * @param {'read'|'create'|'update'|'approve'} verb
 * @param {string} [moduleKey]  the module the route belongs to, when it has
 *   one. A grant is per module, so without it only the role is consulted —
 *   which is the floor, never more.
 */
export function can(user, area, verb, moduleKey) {
  if (!user || !user.role) return deny(CODES.NO_ACCESS, 'Not signed in.');

  const role = byKey[user.role];
  if (!role) return deny(CODES.NO_ACCESS, 'Unknown role.');

  if (!AREAS.includes(area)) return deny(CODES.NO_ACCESS, `There is no area called ${area}.`);

  const need = NEEDS[verb];
  if (need === undefined) return deny(CODES.NO_ACCESS, `There is no action called ${verb}.`);

  const fromRole = ACCESS_GRID[user.role][area];

  // A grant raises one person on one module, and reaches view or edit only.
  // Approve is never granted, so the acts that carry medicolegal or money
  // weight stay with the role that answers for them.
  const granted = moduleKey ? grantedLevel(user, moduleKey, area) : ACCESS.NONE;
  const held = Math.max(fromRole, granted);

  if (held >= need) return allow();

  // Say which of the two refusals it is. "May write but not approve" is a
  // different conversation from "has no business here at all".
  if (verb === 'approve' && held >= ACCESS.WRITE) {
    return deny(CODES.NEEDS_APPROVE, `${role.name} may work in ${area} but may not approve there.`);
  }
  if (held === ACCESS.READ && need >= ACCESS.WRITE) {
    return deny(CODES.NO_ACCESS, `${role.name} may only read ${area}.`);
  }
  return deny(CODES.NO_ACCESS, `${role.name} has no access to ${area}.`);
}

/**
 * Reserved permissions belong to Super Admin alone and cannot be granted to
 * another role — not even by a Super Admin. The grant path refuses, so there
 * is no sequence of clicks that ends with Accounts able to delete records.
 */
export function canGrant(user, roleKey, permission) {
  const r = can(user, 'access', 'approve');
  if (!r.ok) return r;

  if (RESERVED.includes(permission) && roleKey !== 'super_admin') {
    return deny(
      CODES.RESERVED,
      `${permission} belongs to Super Admin alone and cannot be granted to ${byKey[roleKey]?.name ?? roleKey}.`,
    );
  }
  return allow();
}

/**
 * The level rule. A user may create or change only a user whose level is
 * below their own. Equal does not count, so an Admin cannot touch another
 * Admin, and only Super Admin manages Admins.
 */
export function canManageUser(user, targetRoleKey) {
  const r = can(user, 'access', 'update');
  if (!r.ok) return r;

  const mine = byKey[user.role]?.level;
  const theirs = byKey[targetRoleKey]?.level;
  if (mine === undefined || theirs === undefined) {
    return deny(CODES.LEVEL, 'Unknown role.');
  }
  if (theirs >= mine) {
    return deny(
      CODES.LEVEL,
      `${byKey[user.role].name} cannot manage ${byKey[targetRoleKey].name}: that is at or above their own level.`,
    );
  }
  return allow();
}

/**
 * A module in the plan but not in the code refuses here, by name and phase,
 * rather than returning an empty page. The gap is the product telling the
 * truth about itself.
 */
export function moduleReady(moduleKey) {
  const m = moduleByKey[moduleKey];
  if (!m) return deny(CODES.NOT_BUILT, `There is no module ${moduleKey}.`);
  if (!m.built) {
    return deny(CODES.NOT_BUILT, `${m.name} is planned for phase ${m.phase} and is not built yet.`);
  }
  return allow();
}
