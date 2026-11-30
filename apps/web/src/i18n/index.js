// Ten languages.
//
// Everything is translated by key, never by English string. A module is
// `module.M11`, a state is `state.approved`, a role is `role.orthodontist`.
// The spine can reword "Medicolegal approval" in English tomorrow and no
// translation breaks, because no translation was keyed to those words.
//
// Where a term has no settled word in a language, the English word in that
// script is used rather than an invented one — because that is what the
// floor and the clinics actually say. "Batch", "invoice", "dispatch" and
// "quality check" are English words in every one of these workplaces, and a
// Sanskritised coinage nobody uses would make the screen harder to read, not
// easier. The names of records — a case reference, a patient's name, a lot
// number — are never translated at all.

import { STRINGS } from './strings.js';

export const LANGUAGES = [
  { code: 'en', name: 'English', own: 'English' },
  { code: 'hi', name: 'Hindi', own: 'हिन्दी' },
  { code: 'mr', name: 'Marathi', own: 'मराठी' },
  { code: 'gu', name: 'Gujarati', own: 'ગુજરાતી' },
  { code: 'kn', name: 'Kannada', own: 'ಕನ್ನಡ' },
  { code: 'te', name: 'Telugu', own: 'తెలుగు' },
  { code: 'ta', name: 'Tamil', own: 'தமிழ்' },
  { code: 'ml', name: 'Malayalam', own: 'മലയാളം' },
  { code: 'bn', name: 'Bangla', own: 'বাংলা' },
  { code: 'pa', name: 'Punjabi', own: 'ਪੰਜਾਬੀ' },
];

const CODES = LANGUAGES.map((l) => l.code);
const KEY = 'avmaligners.language';

/** The language last chosen, else the one the browser asks for, else English. */
export function storedLanguage() {
  try {
    const saved = localStorage.getItem(KEY);
    if (CODES.includes(saved)) return saved;
  } catch { /* storage can be unavailable; the browser still has an opinion */ }

  for (const want of navigator.languages ?? []) {
    const base = String(want).toLowerCase().split('-')[0];
    if (CODES.includes(base)) return base;
  }
  return 'en';
}

export function rememberLanguage(code) {
  try { localStorage.setItem(KEY, code); } catch { /* fine without it */ }
  document.documentElement.setAttribute('lang', code);
}

/**
 * Look a key up.
 *
 * Falls back to English, and then to the key's own last part turned into
 * words — so a module added to the spine before anybody translates it shows
 * its English name rather than `module.M26`, which would be a bug on screen.
 */
export function translator(code) {
  const table = STRINGS[code] ?? {};
  const english = STRINGS.en ?? {};
  return function t(key, fallback) {
    return table[key] ?? english[key] ?? fallback ?? readable(key);
  };
}

const readable = (key) => String(key).split('.').pop().replace(/_/g, ' ')
  .replace(/^./, (c) => c.toUpperCase());

/**
 * A date, DD-MM-YYYY, in every language.
 *
 * The house standard is the house standard: a date on an invoice has to
 * match a date on a courier docket, and the digits stay Western for the same
 * reason — a reference a person reads aloud over the phone has to be the one
 * the other person types in.
 */
export function formatDate(value) {
  if (!value) return '—';
  const d = new Date(value);
  if (Number.isNaN(+d)) return '—';
  const two = (n) => String(n).padStart(2, '0');
  return `${two(d.getDate())}-${two(d.getMonth() + 1)}-${d.getFullYear()}`;
}

/** Whole rupees, grouped the Indian way, in every language. */
export function formatMoney(paise) {
  if (paise == null) return '—';
  const rupees = Math.round(Number(paise) / 100);
  return `₹${rupees.toLocaleString('en-IN')}`;
}
