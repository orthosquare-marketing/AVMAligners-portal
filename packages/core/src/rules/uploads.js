// What may be uploaded, how big, and when the portal has to stop.
//
// Like every other rule here these are pure functions: give one a kind and a
// size and it answers, with no database, no stream and no filesystem. The
// route does the streaming; this file does the refusing, so every refusal a
// person can hit is demonstrable in a test.

import { FILE_KINDS, FILE_KIND_KEYS, STORAGE, SETTINGS } from '../constants.js';
import { allow, deny, CODES } from './result.js';

const mb = (n) => `${Math.round((n / (1024 * 1024)) * 10) / 10} MB`;

/** Is this a kind of file the portal knows about? */
export function fileKind(kind) {
  const k = FILE_KINDS[kind];
  if (!k) {
    return deny(CODES.GUARD, `There is no kind of file called ${kind}.`);
  }
  return allow();
}

/**
 * May a file of this kind, this size, with this content type, be uploaded?
 *
 * The size is checked twice by the caller: once against the length the
 * browser declares, to refuse before reading 200 MB, and once against what
 * actually arrived, because the declared length is a claim.
 */
export function mayUpload({ kind, bytes, mime } = {}) {
  const known = fileKind(kind);
  if (!known.ok) return known;

  const k = FILE_KINDS[kind];

  if (mime && !k.mime.includes(mime)) {
    return deny(
      CODES.GUARD,
      `A ${k.name.toLowerCase()} cannot be a ${mime} file.`,
    );
  }

  if (typeof bytes === 'number' && bytes > k.max_bytes) {
    return deny(
      CODES.GUARD,
      `A ${k.name.toLowerCase()} may be up to ${mb(k.max_bytes)}. This one is ${mb(bytes)}.`,
    );
  }

  if (bytes === 0) {
    return deny(CODES.GUARD, 'This file is empty.');
  }

  return allow();
}

/**
 * How the storage is doing, and whether another file may go in.
 *
 * Everything the portal holds shares one budget — records, registers, the
 * audit trail and the files — so this is about the database and not about
 * the files alone. A full cluster cannot write an audit event, and a portal
 * that cannot write its audit trail has to stop, not carry on quietly.
 */
export function storageState({ used_bytes = 0, budget_bytes = STORAGE.budget_bytes } = {}) {
  const share = budget_bytes > 0 ? used_bytes / budget_bytes : 0;
  return {
    used_bytes,
    budget_bytes,
    free_bytes: Math.max(0, budget_bytes - used_bytes),
    share,
    // 'fine' | 'nearly_full' | 'full'
    level: share >= STORAGE.refuse_at ? 'full'
      : share >= STORAGE.warn_at ? 'nearly_full'
        : 'fine',
  };
}

/** May anything more go in at all? Asked before every upload. */
export function mayStore(usage, incoming_bytes = 0) {
  const s = storageState(usage);

  if (s.level === 'full') {
    return deny(
      CODES.GUARD,
      `Storage is ${Math.round(s.share * 100)}% full, so nothing more can be uploaded. `
      + 'Older files have to be removed, or the database tier raised, before this will work.',
    );
  }

  if (incoming_bytes > s.free_bytes) {
    return deny(
      CODES.GUARD,
      `There is ${mb(s.free_bytes)} of room left and this file is ${mb(incoming_bytes)}.`,
    );
  }

  return allow(s.level === 'nearly_full'
    ? { warning: 'nearly_full', share: s.share }
    : undefined);
}

/**
 * Where a file is in its retention, worked out from its age.
 *
 * The settings have promised this since the spine was written — kept 180
 * days, flagged at 166, archived after 30 — and nothing read them, because
 * there was no file to apply them to. This is the reading of them.
 *
 * It returns what the file's state *should* be, and the sweep moves it. It
 * never returns `held`: a hold is a decision a person made and no arithmetic
 * overrules it.
 */
export function retentionDue(file, now = new Date()) {
  if (!file?.created_at) return null;
  if (file.state === 'held' || file.state === 'expired') return null;

  const days = Math.floor((now - new Date(file.created_at)) / 86400000);

  if (days >= SETTINGS.scan_retention_days) return 'expired';
  if (days >= SETTINGS.scan_flag_days) return 'flagged';
  if (days >= SETTINGS.scan_archive_days) return 'archived';
  return null;
}

export const FILE_KIND_LIST = FILE_KIND_KEYS.map((k) => ({ key: k, ...FILE_KINDS[k] }));
