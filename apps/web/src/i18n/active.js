// The language in force, for the places a React context cannot reach.
//
// Most of this front end is small standalone components that render a table
// cell. Threading a translator through every one of them would mean touching
// fifty call sites to add a language and touching them again to add the
// next, so the current translator lives here instead and the helpers below
// read it.
//
// It is set before the language state changes, so the re-render that follows
// already sees the new one. That is the whole of the trick, and it is only
// safe because a language change always re-renders the entire tree.

import { translator } from './index.js';

let current = translator('en');
let code = 'en';

export function setActiveLanguage(next) {
  code = next;
  current = translator(next);
  document.documentElement.setAttribute('lang', next);
}

export const activeLanguage = () => code;

/** A key, in the language in force. */
export const t = (key, fallback) => current(key, fallback);

/** The word for a state a record is in. */
export const stateWord = (s) => (s ? t(`state.${s}`) : '—');

/** The name of a module, by the spine's key. */
export const moduleName = (m) => (m?.key ? t(`module.${m.key}`, m.name) : '—');

/** The name of an area of the business. */
export const areaName = (a) => (a ? t(`area.${a}`) : '—');

/** The name of a role, by its key. */
export const roleName = (r) => (r ? t(`role.${r}`) : '—');

/**
 * A value with no translation of its own — a supply type, an arch, a payment
 * method. These are short controlled words rather than sentences, and the
 * ones worth translating have their own keys; the rest read as they are
 * stored. Left as one function so that adding a key later is a one-line
 * change here rather than a hunt through the screens.
 */
export const words = (s) => {
  if (s === null || s === undefined || s === '') return '—';
  const key = `word.${s}`;
  const got = t(key, null);
  if (got) return got;
  return String(s).replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());
};
