// References a person can read aloud.
//
// AVM-2026-0884. LOT-2611-B. BX-0456. A partner quotes one down a telephone
// line, the floor writes one on a tray, an auditor finds one in a register.
// None of them ever sees a database id.
//
// Formatting and parsing live together here so they cannot drift apart. The
// counter itself belongs to the database (a findOneAndUpdate on a sequence
// document); this file only decides what the number looks like.

import { REFS } from './constants.js';

const pad = (n, w) => String(n).padStart(w, '0');

/**
 * @param {string} kind     a key of REFS
 * @param {number} seq      the next number in that series
 * @param {{year?: number, date?: Date}} at
 */
export function makeRef(kind, seq, at = {}) {
  const spec = REFS[kind];
  if (!spec) throw new Error(`No reference shape for ${kind}`);

  const d = at.date ? new Date(at.date) : new Date();
  const year = at.year ?? d.getFullYear();
  const ddmm = pad(d.getDate(), 2) + pad(d.getMonth() + 1, 2);

  switch (spec.shape) {
    case 'AVM-YYYY-NNNN':
    case 'INV-YYYY-NNNN':
    case 'RCP-YYYY-NNNN':
    case 'PO-YYYY-NNNN':
    case 'PR-YYYY-NNNN':
    case 'AC-YYYY-NNNNN':
    case 'RR-YYYY-NNNN':
    case 'SG-YYYY-NNNN':
    case 'CQ-YYYY-NNNN':
      return `${spec.prefix}-${year}-${pad(seq, spec.width)}`;

    case 'NC-YYYY-NNN':
    case 'OF-YYYY-NNN':
    case 'DSC-YYYY-NNN':
      return `${spec.prefix}-${year}-${pad(seq, spec.width)}`;

    // A lot is named for the day it was received plus a letter, because that
    // is how stores already talk: "the second lot that came in on the 26th".
    case 'LOT-DDMM-A':
      return `${spec.prefix}-${ddmm}-${letter(seq)}`;

    default:
      return `${spec.prefix}-${pad(seq, spec.width)}`;
  }
}

// 1 → A, 26 → Z, 27 → AA.
function letter(n) {
  let s = '';
  let x = n;
  while (x > 0) {
    const r = (x - 1) % 26;
    s = String.fromCharCode(65 + r) + s;
    x = Math.floor((x - 1) / 26);
  }
  return s || 'A';
}

/**
 * The key its counter is stored under.
 *
 * A reference whose shape carries the year restarts each January, so its
 * counter is keyed by year: INV-2026-0001 and INV-2027-0001 are both correct.
 * A reference with no year in it must never restart, or CP-0001 is handed out
 * again in January to a different partner. Keying every counter by year — the
 * obvious thing — produces exactly that, silently, twelve months after
 * anybody would think to look for it.
 */
export function seqKey(kind, date = new Date()) {
  const spec = REFS[kind];
  if (!spec) throw new Error(`No reference shape for ${kind}`);
  if (spec.shape.includes('YYYY')) return `${kind}:${new Date(date).getFullYear()}`;
  if (spec.shape.includes('DDMM')) return `${kind}:${new Date(date).toISOString().slice(0, 10)}`;
  return kind;
}

const PATTERNS = {
  case:           /^AVM-(\d{4})-(\d{4})$/,
  partner:        /^CP-(\d{4})$/,
  dentist:        /^DR-(\d{5})$/,
  patient:        /^PT-(\d{6})$/,
  lot:            /^LOT-(\d{4})-([A-Z]+)$/,
  batch:          /^BT-(\d{4})$/,
  box:            /^BX-(\d{4})$/,
  invoice:        /^INV-(\d{4})-(\d{4})$/,
  receipt:        /^RCP-(\d{4})-(\d{4})$/,
  ticket:         /^TKT-(\d{5})$/,
  nonconformance: /^NC-(\d{4})-(\d{3})$/,
  purchase_order: /^PO-(\d{4})-(\d{4})$/,
  requisition:    /^PR-(\d{4})-(\d{4})$/,
  consignment:    /^CN-(\d{6})$/,
  aligner_credit: /^AC-(\d{4})-(\d{5})$/,
};

/**
 * Work out what somebody typed into the search box. A person who types a
 * reference should land on the record, whatever case they used and whatever
 * spaces they left around it.
 */
export function parseRef(input) {
  const s = String(input ?? '').trim().toUpperCase();
  for (const [kind, re] of Object.entries(PATTERNS)) {
    if (re.test(s)) return { kind, ref: s };
  }
  return null;
}

export function isRef(input) {
  return parseRef(input) !== null;
}
