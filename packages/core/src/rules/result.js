// Every rule answers in the same shape.
//
//   { ok: true }
//   { ok: false, code: 'NO_ACCESS', reason: 'Dispatch may not approve in money.' }
//
// code   — stable, for the interface and the tests
// reason — a sentence a person can read, naming what was refused and why.
//          It never names a database field or an internal id.
//
// A refusal is a result, not an exception. The route turns it into a status
// code; the rule never throws and never logs.

export function allow() {
  return { ok: true };
}

export function deny(code, reason) {
  return { ok: false, code, reason };
}

export const CODES = {
  NO_ACCESS: 'NO_ACCESS',                 // the role may not do this at all
  NEEDS_APPROVE: 'NEEDS_APPROVE',         // may write, may not approve
  OUT_OF_SCOPE: 'OUT_OF_SCOPE',           // not this user's record — answered as 404
  RESERVED: 'RESERVED',                   // Super Admin only, cannot be granted
  LEVEL: 'LEVEL',                         // cannot manage at or above own level
  NOT_BUILT: 'NOT_BUILT',                 // module exists in the plan, not yet in the code
  UNKNOWN_STATE: 'UNKNOWN_STATE',
  NO_SUCH_MOVE: 'NO_SUCH_MOVE',           // not a move this entity makes
  WRONG_STATE: 'WRONG_STATE',             // a real move, from the wrong state
  NOT_YOURS_TO_MOVE: 'NOT_YOURS_TO_MOVE', // the right move, the wrong role
  GUARD: 'GUARD',                         // a condition was not met
  UNDECIDED: 'UNDECIDED',                 // a setting this needs has not been decided
};
