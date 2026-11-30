// Rows in, tables out.
//
// The dictionaries are written as rows — one key, ten columns — because that
// is the shape a person can check. The app wants the opposite shape, one
// table per language, so it is built here once at load.

import { UI_ROWS } from './ui.js';
import { MODULE_ROWS } from './modules.js';
import { STATE_ROWS } from './states.js';

export const ORDER = ['en', 'hi', 'mr', 'gu', 'kn', 'te', 'ta', 'ml', 'bn', 'pa'];

const ROWS = { ...UI_ROWS, ...MODULE_ROWS, ...STATE_ROWS };

export const STRINGS = (() => {
  const out = Object.fromEntries(ORDER.map((code) => [code, {}]));
  for (const [key, columns] of Object.entries(ROWS)) {
    ORDER.forEach((code, i) => {
      // A blank column is left blank rather than filled with English here;
      // the lookup falls back to English at read time, so a gap stays a gap
      // and can be found.
      if (columns[i]) out[code][key] = columns[i];
    });
  }
  return out;
})();

/** Which keys have no translation in which language. Used by a check, and
 *  worth having because a missing word is otherwise invisible until somebody
 *  working in that language opens that screen. */
export function missing() {
  const gaps = {};
  for (const [key, columns] of Object.entries(ROWS)) {
    for (let i = 0; i < ORDER.length; i += 1) {
      if (!columns[i]) (gaps[ORDER[i]] ??= []).push(key);
    }
  }
  return gaps;
}

export const KEY_COUNT = Object.keys(ROWS).length;
