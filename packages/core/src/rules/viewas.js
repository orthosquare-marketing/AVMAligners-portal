// Viewing the portal as a role.
//
// Decided 03-12-2026. The Super Admin picks a **role** — never a person — and
// sees exactly that role's menu, screens and controls, so that "what does
// Namrata actually see when she signs in?" is a question with an answer
// rather than a guess. There is one rule and it is absolute: **nothing he
// presses while viewing acts in anybody's name.**
//
// Why a role and not a person. Signing in as a named colleague would make
// every record in the audit trail a lie — their name against an action they
// did not take. A role has no name to borrow. The cost is that roles scoped
// to one person (a partner, a dentist, a sales member) show empty lists,
// because the Super Admin is not that person and the scope is built from who
// you are. That is the honest answer and the screen says so, rather than
// quietly lending him somebody's records to make the tables look full.
//
// What is borrowed is the role's floor and nothing else: no grants, no
// territories, no stations, no partner or dentist of his own. A grant is
// given to a person, so a view of a role must not carry one.

import { LOGINS } from '../constants.js';
import { allow, deny } from './result.js';

const byKey = Object.fromEntries(LOGINS.map((l) => [l.key, l]));

// The one role that may do this. Not a level test: "anybody above 90" is the
// kind of rule that quietly admits a new role nobody meant to admit.
export const MAY_VIEW_AS = 'super_admin';

/**
 * May this user view the portal as `roleKey`, and what does that user look
 * like while they do?
 *
 * Returns the shadow user, which is deliberately thin. Everything personal is
 * dropped rather than carried over, because carrying any of it would make the
 * view a mixture of two people and tell him nothing true about either.
 */
export function viewAs(user, roleKey) {
  if (!user) return deny('NO_ACCESS', 'Not signed in.');

  if (user.role !== MAY_VIEW_AS) {
    return deny('NO_ACCESS', 'Only the Super Admin can view the portal as another role.');
  }

  const login = byKey[roleKey];
  if (!login) return deny('NO_ACCESS', `There is no role called ${roleKey}.`);

  // Viewing as yourself is simply not viewing. Allowing it would put a banner
  // on the screen saying he is somebody he already is.
  if (roleKey === MAY_VIEW_AS) {
    return deny('NO_ACCESS', 'That is the role you already hold.');
  }

  return {
    ...allow(),
    user: {
      id: user.id,
      name: user.name,
      email: user.email,
      role: login.key,
      level: login.level,
      // Nothing personal is borrowed. See the note at the top of the file.
      grants: [],
      partner_id: null,
      dentist_id: null,
      territories: [],
      stations: [],
    },
    // What the screen needs to tell him, so an empty table reads as a fact
    // about the scope and not as a portal that is broken.
    personal: login.scope !== 'all',
    login,
  };
}

/**
 * Every role he may look through, for the picker. Ordered as the spine orders
 * them, which is the order the access grid is read in.
 */
export function viewableRoles() {
  return LOGINS
    .filter((l) => l.key !== MAY_VIEW_AS)
    .map((l) => ({ key: l.key, name: l.name, scope: l.scope, personal: l.scope !== 'all' }));
}
