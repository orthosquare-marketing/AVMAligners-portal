// GET /api/meta — the spine, served.
//
// One endpoint tells the front end everything about the shape of this system:
// the logins and what each may reach, the modules and which are built, every
// lifecycle, the registers, which settings have not been decided.
//
// The front end therefore has no copy of any of it. No duplicated role list
// to drift, no state names typed into a React component, no menu that shows a
// screen the API will refuse. When the business changes, the spine changes,
// and the interface follows on the next page load.
//
// It is also the fastest honest answer to "what does this portal do", which
// is why the International Desk's equivalent is the first thing worth looking
// at when reviewing it.

import {
  LOGINS, AREAS, ACCESS, ACCESS_GRID, MODULES, LIFECYCLES,
  REGISTERS, SETTINGS, UNDECIDED, RESERVED, REFS, levelFor,
  PHASE, OUT_OF_PHASE, inPhase,
  LEAD_SOURCES, BUSINESS_TYPES, CONSENT_METHODS, PRACTICE_TYPES,
} from '@avm/core';

const LETTER = { 0: 'none', 1: 'read', 2: 'write', 3: 'full' };

export function meta({ release = 'dev', outOfPhase = OUT_OF_PHASE.modules } = {}) {
  return {
    product: SETTINGS.product,
    brand: SETTINGS.brand,
    release,

    logins: LOGINS.map((l) => ({
      key: l.key, no: l.no, name: l.name, level: l.level, scope: l.scope,
      access: Object.fromEntries(AREAS.map((a) => [a, LETTER[ACCESS_GRID[l.key][a]]])),
    })),

    areas: AREAS,
    access_levels: Object.fromEntries(Object.entries(ACCESS).map(([k, v]) => [v, k.toLowerCase()])),
    reserved: RESERVED,

    modules: MODULES.map((m) => ({ ...m })),

    lifecycles: Object.fromEntries(
      Object.entries(LIFECYCLES).map(([entity, spec]) => [entity, {
        start: spec.start,
        states: spec.states,
        moves: spec.moves.map((m) => ({ from: m.from, to: m.to, by: m.by, needs: m.needs ?? [] })),
      }]),
    ),

    registers: REGISTERS.map((r) => ({ ...r })),

    // The controlled lists a screen has to draw as a list of choices. Served
    // from the spine for the same reason the states are: a copy of them typed
    // into a React component is a copy that drifts, and the day somebody adds
    // a source the form would still offer yesterday's.
    lists: {
      lead_sources: LEAD_SOURCES,
      business_types: BUSINESS_TYPES,
      consent_methods: CONSENT_METHODS,
      practice_types: PRACTICE_TYPES,
    },

    settings: SETTINGS,
    // Named plainly, so a gap in the decisions is visible in the product
    // rather than sitting in a document nobody opens.
    undecided: UNDECIDED,

    references: Object.fromEntries(
      Object.entries(REFS).map(([k, v]) => [k, v.shape]),
    ),
    // Which phase the portal is running, and what that holds back. Said out
    // loud so that anybody reading the API can see the difference between a
    // module that does not exist and one that is waiting its turn.
    phase: PHASE,
    out_of_phase: { ...OUT_OF_PHASE, modules: outOfPhase },
  };
}

/**
 * What this particular user may see of it. The menu is built from this, so a
 * screen the API would refuse is never drawn — and an unbuilt module is drawn
 * as a named gap rather than left out, because a partner who can see what is
 * coming does not have to ask.
 */
export function metaForUser(user, { release = 'dev', outOfPhase = OUT_OF_PHASE.modules } = {}) {
  const full = meta({ release, outOfPhase });
  const grid = ACCESS_GRID[user.role] ?? {};

  return {
    ...full,
    me: {
      name: user.name,
      role: user.role,
      role_name: LOGINS.find((l) => l.key === user.role)?.name ?? user.role,
      level: user.level,
      // Who this login *is*, as the records name them. Added 06-12-2026 so a
      // screen can answer "is this row mine?" — which is what `heldBy` asks
      // of a turn. Without them a treating dentist reading their own case
      // was told it was waiting on a treating dentist, in the third person.
      // These are the reader's own identifiers and nobody else's, and they
      // name no record the reader cannot already reach.
      id: String(user._id ?? user.id ?? ''),
      dentist_id: user.dentist_id ?? null,
      partner_id: user.partner_id ?? null,
      territories: user.territories ?? [],
      stations: user.stations ?? [],
      access: Object.fromEntries(AREAS.map((a) => [a, LETTER[grid[a] ?? 0]])),
    },
    // Per module, not per area, and through levelFor so that a grant counts.
    // Filtering on the role's area alone hid a granted module from the menu
    // while the API answered its requests perfectly well: the access was
    // real and unreachable. The level travels with each item so a screen can
    // offer exactly the controls the server would allow, instead of drawing
    // a button whose only job is to be refused.
    // Modules held back from this phase are left out entirely rather than
    // drawn as a gap: an unbuilt module is a promise, but a module switched
    // off by a decision is just noise on somebody's screen today.
    menu: MODULES
      .filter((m) => !outOfPhase.includes(m.key))
      .map((m) => ({ ...m, held: levelFor(user, m.key).level }))
      .filter((m) => m.held >= ACCESS.READ)
      .map((m) => ({
        key: m.key, name: m.name, area: m.area, built: m.built, phase: m.phase,
        level: m.held,
        // What this module is called to the person reading it.
        //
        // A channel partner's "Channel partner accounts" holds exactly one
        // account — their own — because that is what scope hands them. The
        // name is right for us and wrong for them, and Gaurav said so the
        // first time he opened his own portal as a partner. The screen now
        // draws their account rather than a directory of one, and the menu
        // should say the same thing.
        ...(m.key === 'M05' && user.partner_id ? { label_key: 'ui.yourAccountTitle' } : {}),
      })),
    // One login sees one list of logins; there is no reason to tell a partner
    // who else exists in the system.
    logins: (grid.access ?? 0) >= ACCESS.READ ? full.logins : undefined,
  };
}
