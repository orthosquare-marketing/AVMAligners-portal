// Reading a field that may have been masked.
//
// `redact` on the server replaces a field this reader may not see with the
// mask — a short string — whatever the field held. It does that to arrays as
// much as to numbers, so a clinical array arrives at a commercial seat as a
// string and every array method on it throws. `??` does not help: it catches
// null, and a mask is not null.
//
// Found on 08-12-2026 by the screen walk. The tooth chart's fields were
// correctly made clinical, and the Sales Programme Head's Treatment plans
// screen went white the moment a plan was opened — taking the menu with it,
// which is why the walk reported a missing menu item rather than a crash.
// Three components had `(x ?? []).filter(...)` in them, each written with the
// shape of the field in mind and not the shape of its mask.
//
// Plain functions in a plain module, so the test can import them without a
// JSX loader — which is the whole reason they are not in `common.jsx`.

export const MASK = '••••';

/** The list, or an empty one. Never throws on a mask. */
export const listOf = (value) => (Array.isArray(value) ? value : []);

/**
 * Whether this was masked, as opposed to empty.
 *
 * The question the screens actually need to ask. To a reader the two are not
 * the same statement: an empty IPR chart says "this plan takes no enamel",
 * and a masked one says "you may not see whether it does". Drawing the
 * second as the first is a false statement about a patient's treatment, so
 * every screen that can receive a masked list says which it is.
 */
export const hidden = (value) => value === MASK;
