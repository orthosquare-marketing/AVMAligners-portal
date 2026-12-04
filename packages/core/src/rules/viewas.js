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
// did not take. A role has no name to borrow.
//
// That held, but it was read too widely (04-12-2026). Roles scoped to one
// person — a partner, a dentist, a sales member — showed empty lists, because
// the scope is built from who you are and the Super Admin is not that person.
// An empty table answers nothing: the whole question was "what does Namrata
// actually see", and "nothing" was never the true answer.
//
// So a view of a personal role now stands in a **representative holder's**
// shoes for reading, and the banner names whose book is on the screen. The
// audit objection does not reach this, because a view cannot write at all —
// app.js refuses every method but GET while one is on, so there is no action
// to put anybody's name against. Nor does this widen what he can read: the
// Super Admin's own scope is already every record in the portal. What it buys
// is seeing those records **arranged the way that role sees them**, which is
// the only thing the view was ever for.
//
// Still not borrowed: grants. A grant is an extra permission given to one
// person for their own reasons, and a view of a role that carried one would
// overstate what the role itself can do. Where no one holds the role yet,
// the old empty view is what is left, and the screen says that is why.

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
 * Returns the shadow user. Nothing of the viewer's own is carried over: a
 * mixture of two people would tell him nothing true about either. Where the
 * role is scoped to a person and `holder` names one, that holder's scope is
 * what the shadow carries, so the screen shows a real book rather than an
 * empty one. Reading only — see the note at the top of the file.
 *
 * @param {object} user     the real user asking
 * @param {string} roleKey  the role to look through
 * @param {{id: string, name: string, partner_id?: string, dentist_id?: string,
 *          territories?: string[], stations?: string[]}} [holder]
 *   somebody who actually holds that role, or nothing if no one does.
 */
export function viewAs(user, roleKey, holder = null) {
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

  // A role whose records belong to one person. Only these have anything to
  // stand in for: a role that sees the whole book sees it whoever is looking.
  const personal = login.scope !== 'all';
  const standIn = personal && holder?.id ? holder : null;

  return {
    ...allow(),
    user: {
      // The id the scope is built from. Inside a view it is the holder's,
      // which is what makes "the leads on my desk" mean anything at all.
      // The real user is kept beside this by app.js, and that is the one the
      // audit writes down — not that there is anything to write, since a view
      // cannot write.
      id: standIn ? standIn.id : user.id,
      name: user.name,
      email: user.email,
      role: login.key,
      level: login.level,
      // A grant is never borrowed. See the note at the top of the file.
      grants: [],
      partner_id: standIn?.partner_id ?? null,
      dentist_id: standIn?.dentist_id ?? null,
      territories: standIn?.territories ?? [],
      stations: standIn?.stations ?? [],
    },
    // What the screen needs to tell him: that this role's records belong to
    // one person, and whose book he is therefore looking at. Where the role
    // is personal and nobody holds it, both of these say so and the empty
    // table reads as a fact about the portal rather than a fault in it.
    personal,
    standingIn: standIn ? { id: standIn.id, name: standIn.name } : null,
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
