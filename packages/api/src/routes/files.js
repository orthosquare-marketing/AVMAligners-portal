// Uploading and reading back the files.
//
// Everything in this file streams. The portal runs on a 512 MB instance and
// accepts a 200 MB video; reading one into memory to check it is the instance
// gone, and two at once is the instance gone twice. So the bytes go from the
// socket into the database and never sit anywhere in between.
//
// That has a consequence worth stating: the size cannot be fully checked
// before the upload starts, because the only honest number is the one that
// arrives. The declared length is checked first to refuse the obvious cases
// cheaply, the stream is cut off at the cap, and what actually arrived is
// checked at the end — and if that fails, the bytes already written are
// removed again. A file that was refused must not leave half of itself in a
// database with 512 MB in it.

import { Router } from 'express';
import { randomUUID } from 'node:crypto';
import busboy from 'busboy';

import {
  mayUpload, mayStore, fileKind, FILE_KINDS, move, storageState, can,
} from '@avm/core';
import { authorize, authorizeMove, withScope, needsModule, notYours } from '../middleware.js';
import { list } from '../handlers.js';

/**
 * Where a file of this kind hangs, and who has to be able to reach that
 * parent before the upload is allowed.
 *
 * A file inherits the scope of its parent rather than carrying a rule of its
 * own: whoever may see the case may see its photographs, and nobody gets at a
 * file by knowing its id.
 */
const PARENTS = {
  record:      { collection: 'cases',     field: 'case_id',     area: 'cases' },
  scan:        { collection: 'cases',     field: 'case_id',     area: 'cases' },
  video:       { collection: 'cases',     field: 'case_id',     area: 'cases' },
  setup:       { collection: 'plans',     field: 'plan_id',     area: 'cases' },
  // The generated stage files, off the plan they were generated from.
  set_files:   { collection: 'plans',     field: 'plan_id',     area: 'cases' },
  pack_photo:  { collection: 'boxes',     field: 'box_id',      area: 'dispatch' },
  document:    { collection: 'documents', field: 'document_id', area: 'quality' },
  partner_doc: { collection: 'partners',  field: 'partner_id',  area: 'partners' },
  // The brand a white-label partner is known by. These hang off the account
  // rather than off the kit, because a kit is versioned and a logo is
  // uploaded before the version it belongs to has been decided on.
  brand_logo:    { collection: 'partners', field: 'partner_id', area: 'partners' },
  brand_artwork: { collection: 'partners', field: 'partner_id', area: 'partners' },
  brand_proof:   { collection: 'partners', field: 'partner_id', area: 'partners' },
  dieline:       { collection: 'partners', field: 'partner_id', area: 'partners' },
};

/**
 * A file is authorised in the area of the thing it hangs off, not in one
 * area of its own.
 *
 * A pack photograph belongs to dispatch, a controlled document to quality, a
 * patient record to cases. Fixing every file route to `cases` gave Dispatch
 * "may only read cases" when closing a box — which is true, and had nothing
 * to do with what they were being refused.
 *
 * Because the kind arrives in the querystring, this is asked inside the
 * handler rather than as middleware. It is still `can`, still the grid, and
 * still the rule's own sentence.
 */
function mayTouch(req, kind, verb) {
  const area = PARENTS[kind]?.area;
  if (!area) return { ok: false, code: 'GUARD', reason: `There is no kind of file called ${kind}.` };
  return can(req.user, area, verb, req.module);
}

/** Every area a file might live in, for the routes that do not know the kind. */
const FILE_AREAS = [...new Set(Object.values(PARENTS).map((p) => p.area))];

// Kinds where a second upload supersedes the first rather than joining it.
// A scan is the one Dr. Kanchan named; photographs are a set, not versions
// of each other, so they are deliberately not here.
const VERSIONED = ['scan'];

export function fileRoutes() {
  const r = Router();
  // Files belong to the record they hang off, so there is no module of their
  // own: M10 is the case file drawer, and that is where the menu entry is.
  r.use(needsModule('M10'), withScope('files'));

  // --- reading --------------------------------------------------------------

  const readsSomeFiles = (req, res, next) => {
    const ok = FILE_AREAS.some((a) => can(req.user, a, 'read', req.module).ok);
    if (!ok) {
      return res.status(403).json({
        error: 'You have no access to anything files are kept against.',
        code: 'NO_ACCESS',
      });
    }
    next();
  };

  /**
   * A file is authorised in the area of the thing it hangs off.
   *
   * CLAUDE.md has said so all along; the file scope did not do it. Every
   * collection a role can reach gets that role's one scope query, and for a
   * planner that query asks a *case*-shaped question — "assigned to me, or in
   * a planning state" — which no file has ever answered. So the planner, the
   * one person whose whole job is to look at what the dentist uploaded, got
   * an empty drawer. The case panel beside it counted the records correctly
   * from the same rows, which is how it went unseen: the timeline said "1
   * records" and the list under it was blank.
   *
   * Found on 07-12-2026 walking the dentist and the planner as a pair.
   *
   * So when a request names its parent, the parent is checked in the parent's
   * own book, under the reader's own scope for it. Visible parent, visible
   * files — and only that parent's files. It cannot widen anything: a parent
   * the reader may not see is not found, and the ordinary file scope still
   * applies to every request that names no parent.
   */
  const throughTheParent = async (req, res, next) => {
    try {
      const named = [
        ['case_id', 'cases'],
        ['plan_id', 'plans'],
        ['box_id', 'boxes'],
        ['document_id', 'documents'],
      ].filter(([q]) => req.query[q]);
      if (named.length !== 1) return next();

      const [field, collection] = named[0];
      const id = String(req.query[field]);
      const parent = await req.db.findOne(collection, req.scopedFor(collection, { _id: id }));
      if (!parent) return notYours(res);

      req.scoped = (filter = {}) => ({ ...filter, [field]: id });
      next();
    } catch (e) { next(e); }
  };

  r.get('/', readsSomeFiles, throughTheParent,
    list({ filterable: ['kind', 'case_id', 'plan_id', 'box_id', 'state'], sort: { created_at: -1 } }));

  /**
   * How much room is left, and what may be uploaded.
   *
   * On the screen before anybody picks a file, because "upload failed" after
   * two minutes of a video is the worst possible way to learn the database
   * is full.
   */
  r.get('/capacity', readsSomeFiles, async (req, res, next) => {
    try {
      const usage = await req.files.usage();
      res.json({
        ...storageState(usage),
        kinds: Object.entries(FILE_KINDS).map(([key, k]) => ({
          key, name: k.name, max_bytes: k.max_bytes, mime: k.mime, note: k.note,
        })),
      });
    } catch (e) { next(e); }
  });

  /**
   * The bytes themselves.
   *
   * Scope decides this like any other read: the record is fetched through
   * req.scoped first, and a file outside it is a 404 exactly as the record
   * would be. Nobody reaches a patient's photograph by guessing an id.
   */
  /**
   * One file, found the same way the list finds them.
   *
   * `req.scoped` asks the reader's own scope for the files collection, and
   * for a planner that question is case-shaped and matches nothing — so a
   * planner could be shown a row in the list (which now reads through the
   * parent) and then be refused the bytes behind it. Two doors into the same
   * drawer have to agree.
   *
   * The parent is checked in the parent's own book under the reader's own
   * scope, so this widens nothing: a file hanging off a case they may not
   * see is still not found.
   *
   * Reads only. Putting a file on hold, below, keeps the strict file scope:
   * that is Admin's act, Admin's scope reaches the record directly, and a
   * write should not become reachable by owning its parent.
   */
  const findFile = async (req, id) => {
    const mine = await req.db.findOne('files', req.scoped({ _id: id }));
    if (mine) return mine;

    const any = await req.db.findOne('files', { _id: id });
    if (!any) return null;
    for (const [field, collection] of [
      ['case_id', 'cases'], ['plan_id', 'plans'],
      ['box_id', 'boxes'], ['document_id', 'documents'],
    ]) {
      if (!any[field]) continue;
      const parent = await req.db.findOne(
        collection, req.scopedFor(collection, { _id: String(any[field]) }));
      if (parent) return any;
    }
    return null;
  };

  r.get('/:id/content', readsSomeFiles, async (req, res, next) => {
    try {
      const found = await findFile(req, req.params.id);
      if (!found) return notYours(res);

      // Read in the area this file's kind belongs to. Scope has already said
      // the record is theirs; this says the book is too.
      const allowed = mayTouch(req, found.kind, 'read');
      if (!allowed.ok) return res.status(403).json({ error: allowed.reason, code: allowed.code });

      if (found.state === 'expired' || found.bytes_removed_at) {
        return res.status(410).json({
          error: 'This file has passed its retention period and the file itself has been removed. What was uploaded, by whom and when is still on the record.',
          code: 'GONE',
        });
      }

      const out = await req.files.get(found._id);
      if (!out) {
        return res.status(410).json({
          error: 'The record for this file exists but its contents are gone.',
          code: 'GONE',
        });
      }

      res.setHeader('Content-Type', out.contentType);
      res.setHeader('Content-Length', out.length);
      // attachment, not inline: a portal that renders whatever somebody
      // uploaded is a portal that renders whatever somebody uploaded.
      res.setHeader('Content-Disposition',
        `attachment; filename="${encodeURIComponent(found.filename)}"`);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      out.stream.pipe(res);
    } catch (e) { next(e); }
  });

  // --- uploading ------------------------------------------------------------

  /**
   * POST /api/files?kind=record&of=<parent id>
   *
   * One file per request, multipart, streamed. The querystring carries the
   * kind and the parent so that both are known before a single byte is read
   * — there is no point parsing 200 MB to discover it was for a case the
   * uploader cannot see.
   */
  r.post('/', async (req, res, next) => {
    try {
      const kind = String(req.query.kind ?? '');
      const known = fileKind(kind);
      if (!known.ok) return res.status(400).json({ error: known.reason, code: known.code });

      const allowed = mayTouch(req, kind, 'create');
      if (!allowed.ok) return res.status(403).json({ error: allowed.reason, code: allowed.code });

      const parent = PARENTS[kind];
      const parentId = String(req.query.of ?? '');
      if (!parentId) {
        return res.status(400).json({ error: `A ${FILE_KINDS[kind].name.toLowerCase()} has to be uploaded against its ${parent.collection.replace(/s$/, '')}.` });
      }

      // The uploader must be able to reach the parent in their own scope.
      // This is what makes a file private: not the id, the parent.
      //
      // `scopedFor(parent.collection, ...)` and not `scoped(...)`. It was
      // `scoped` until 07-12-2026, which applied the **files** scope filter
      // to the parent's collection — so a planner uploading against a plan
      // was matched with the case-shaped filter their files scope returns,
      // against a collection that has no `planner_id` and none of those
      // states, and the upload came back "not found" on a plan sitting right
      // in front of them.
      //
      // It went unnoticed because for a dentist and a partner the two
      // filters happen to coincide: their file scope narrows on `dentist_id`
      // and `partner_id`, and a case and a plan both carry those. The one
      // seat whose scope is shaped differently was the one that could not
      // upload, and that is the seat set generation belongs to.
      //
      // Same fault as the planner's patients and dentists on the same day,
      // and the machine search before it: a filter handed to a collection
      // that does not have the fields it names. The query works, matches
      // nothing, and reads as "no such thing".
      const owner = await req.db.findOne(
        parent.collection, req.scopedFor(parent.collection, { _id: parentId }));
      if (!owner) return notYours(res);

      // Refuse on the declared length before reading anything.
      const declared = Number(req.headers['content-length'] ?? 0);
      const room = await req.files.usage();
      // The incoming file counts against the budget only where the files
      // live in the same place as everything else. With the bytes in S3 the
      // cluster still has to have room to write the record and the audit
      // event — which is what this guard is really for — but a 200 MB film
      // is no longer taking any of it, and counting it would refuse uploads
      // for filling a database they never touch.
      const space = mayStore(room, room.files_share_budget === false ? 0 : declared);
      if (!space.ok) return res.status(507).json({ error: space.reason, code: 'NO_ROOM' });

      const cap = FILE_KINDS[kind].max_bytes;
      if (declared && declared > cap * 1.1) {
        const check = mayUpload({ kind, bytes: declared });
        if (!check.ok) return res.status(413).json({ error: check.reason, code: check.code });
      }

      const id = randomUUID();
      let answered = false;
      const fail = (status, body) => {
        if (answered) return;
        answered = true;
        res.status(status).json(body);
      };

      // An upload arrives as multipart. Anything else — a raw body, a JSON
      // post, a client that forgot the boundary — makes busboy throw from
      // its constructor, which became a 500 and the word "Something went
      // wrong". Found on 07-12-2026 walking the fifty flows, where a script
      // posting raw bytes crashed the route six times and said nothing
      // about why.
      //
      // A 500 for a malformed request is wrong twice over: it reads as the
      // portal being broken when it is the caller that is, and it tells the
      // caller nothing they can act on. Every other refusal in this file
      // carries a reason; this one now does too.
      let bb;
      try {
        bb = busboy({
          headers: req.headers,
          limits: { files: 1, fileSize: cap, fields: 4 },
        });
      } catch {
        return res.status(400).json({
          error: 'An upload has to be sent as a form with the file in it '
            + `(multipart/form-data). This arrived as ${req.headers['content-type'] || 'nothing'}.`,
          code: 'NOT_MULTIPART',
        });
      }

      let fileSeen = false;
      let note = null;
      let tooBig = false;
      let written = null;
      let filename = null;
      let contentType = null;
      // The write is in flight when busboy says it has finished parsing:
      // busboy's 'close' fires once the stream is consumed, and consuming it
      // is not the same as the database having finished with it. Holding the
      // promise is what makes 'close' wait for the bytes to actually land.
      //
      // The memory store hid this completely — it resolves in the same tick,
      // so 'close' always ran last and every test passed. Against a real
      // GridFS the write takes long enough that 'close' won the race and
      // every upload came back "No file was attached".
      let storing = null;

      bb.on('field', (name, value) => {
        if (name === 'note') note = String(value).slice(0, 500);
      });

      bb.on('file', async (name, stream, info) => {
        fileSeen = true;
        filename = info.filename || 'upload';
        contentType = info.mimeType || 'application/octet-stream';

        const allowed = mayUpload({ kind, mime: contentType });
        if (!allowed.ok) {
          stream.resume();
          return fail(415, { error: allowed.reason, code: allowed.code });
        }

        // busboy raises this when the cap is passed; the stream is cut off
        // there, so the database never sees more than the cap even if
        // somebody lies about the length.
        stream.on('limit', () => { tooBig = true; });

        storing = req.files.put(id, stream, {
          filename, contentType,
          metadata: { kind, [parent.field]: parentId },
        });
        try {
          written = await storing;
        } catch {
          await req.files.remove(id).catch(() => {});
          return fail(500, { error: 'The file could not be stored.' });
        }
      });

      bb.on('close', async () => {
        if (answered) return;
        try {
          // Wait for the bytes to land before deciding anything about them.
          if (storing) await storing.catch(() => {});
          if (!fileSeen || !written) {
            return fail(400, { error: 'No file was attached.' });
          }

          if (tooBig) {
            // Half a refused file in a 512 MB database is worse than no file.
            await req.files.remove(id).catch(() => {});
            return fail(413, {
              error: mayUpload({ kind, bytes: cap + 1 }).reason,
              code: 'GUARD',
            });
          }

          // What actually arrived, now that it has.
          const real = mayUpload({ kind, bytes: written.size, mime: contentType });
          if (!real.ok) {
            await req.files.remove(id).catch(() => {});
            return fail(413, { error: real.reason, code: real.code });
          }
          const roomNow = mayStore(await req.files.usage(), 0);
          if (!roomNow.ok) {
            await req.files.remove(id).catch(() => {});
            return fail(507, { error: roomNow.reason, code: 'NO_ROOM' });
          }

          const now = new Date();

          // Which scan of this case this is. Counted from the scans that are
          // already here rather than kept anywhere, so a deleted or expired
          // one cannot leave a gap in the numbering that looks like a
          // missing file. Dr. Kanchan, 07-12-2026: with several scans on a
          // case there has to be a way to say which one to work from.
          const versioned = VERSIONED.includes(kind) && parent.field === 'case_id';
          let version = null;
          if (versioned) {
            const { rows: already } = await req.db.find(
              'files', { case_id: parentId, kind }, { limit: 200 });
            version = already.length + 1;
            // The new one is the one to use. The usual reason for a second
            // scan is that the first was wrong, and a planner should not have
            // to go and mark it. Anybody can move the marker afterwards.
            for (const old of already.filter((f) => f.use_this)) {
              await req.db.update('files', { _id: old._id }, { use_this: false });
            }
          }

          const record = await req.db.insert('files', {
            _id: id,
            kind,
            version,
            use_this: versioned,
            filename,
            content_type: contentType,
            size_bytes: written.size,
            sha256: written.sha256,
            note,
            [parent.field]: parentId,
            // The scope keys of whatever it hangs off, copied so that a
            // filter on this one collection can answer "whose file is this".
            partner_id: owner.partner_id ?? (parent.collection === 'partners' ? owner._id : null),
            case_id: parent.field === 'case_id' ? parentId : (owner.case_id ?? null),
            dentist_id: owner.dentist_id ?? null,
            state: 'uploaded',
            state_changed_at: now,
            state_changed_by: req.user.id,
            created_at: now,
            created_by: req.user.id,
            updated_at: now,
            updated_by: req.user.id,
          });

          await req.audit('file.upload', 'file', record.filename, {
            after: { kind, size_bytes: written.size, of: parentId },
          });

          answered = true;
          res.status(201).json({
            ...req.redact(record),
            storage: storageState(await req.files.usage()),
          });
        } catch (e) {
          await req.files.remove(id).catch(() => {});
          fail(500, { error: 'The file could not be stored.' });
        }
      });

      bb.on('error', async () => {
        await req.files.remove(id).catch(() => {});
        fail(400, { error: 'The upload did not complete.' });
      });

      req.pipe(bb);
    } catch (e) { next(e); }
  });

  // --- the lifecycle --------------------------------------------------------

  /**
   * Hold a file, or let it go again.
   *
   * The sweep deletes on a timer; a hold is how a person stops it when a
   * complaint, a dispute or a regulator means a file has to outlive its
   * retention. It is Admin's, it needs a reason, and both are in the trail.
   */
  /**
   * Which version of a case's scan to work from.
   *
   * The newest is marked on arrival, which is right nearly always and wrong
   * exactly when a rescan turns out worse than the one before it. Dr.
   * Kanchan asked for the identification; this is how it is moved.
   */
  r.post('/:id/use-this', async (req, res, next) => {
    try {
      const found = await req.db.findOne('files', req.scoped({ _id: req.params.id }));
      if (!found) return notYours(res);
      if (!VERSIONED.includes(found.kind)) {
        return res.status(409).json({
          code: 'GUARD',
          error: 'Only a scan carries versions. Photographs are a set rather than '
            + 'versions of one another.',
        });
      }
      if (!mayTouch(req, found.kind, 'update')) return notYours(res);

      const { rows: siblings } = await req.db.find(
        'files', { case_id: found.case_id, kind: found.kind }, { limit: 200 });
      for (const f of siblings) {
        if (Boolean(f.use_this) === (String(f._id) === String(found._id))) continue;
        await req.db.update('files', { _id: f._id }, {
          use_this: String(f._id) === String(found._id),
          updated_at: new Date(),
          updated_by: req.user.id,
        });
      }
      await req.audit('file.use_this', 'file', found.filename, {
        after: { version: found.version },
      });
      res.json({ ...req.redact(found), use_this: true });
    } catch (e) { next(e); }
  });

  r.post('/:id/state', async (req, res, next) => {
    try {
      const found = await req.db.findOne('files', req.scoped({ _id: req.params.id }));
      if (!found) return notYours(res);

      // A move asks for read on the record's own area and lets the lifecycle
      // decide who may make it — the same exception every other state route
      // uses, applied to whichever area this file's kind lives in.
      const allowed = mayTouch(req, found.kind, 'read');
      if (!allowed.ok) return res.status(403).json({ error: allowed.reason, code: allowed.code });

      const out = move('scan_file', found, req.body.to, req.user, {
        reason: req.body.reason,
      });
      if (!out.ok) {
        return res.status(out.code === 'NOT_YOURS_TO_MOVE' ? 403 : 409)
          .json({ error: out.reason, code: out.code });
      }

      // Taking back a wrong upload.
      //
      // Gaurav, 07-12-2026: "an upload which already did but never
      // committed... that is doable if that is not causing any harm." The
      // harm is the whole test, so it is checked rather than assumed.
      //
      // Only the person who uploaded it, or Admin. Somebody else withdrawing
      // your upload is not a correction, it is a deletion with extra steps.
      // And only while nothing has been built on it: a file named as the
      // plan the dentist is being asked to seal, or already sealed, is not a
      // mistake anybody may quietly take back.
      if (req.body.to === 'withdrawn') {
        const mine = String(found.created_by) === String(req.user.id);
        const boss = ['admin', 'super_admin'].includes(req.user.role);
        if (!mine && !boss) {
          return res.status(403).json({
            error: 'A file is withdrawn by whoever uploaded it.',
            code: 'NOT_YOURS',
          });
        }

        const named = await req.db.findOne('plans', { plan_file_id: String(found._id) });
        if (named) {
          return res.status(409).json({
            error: named.state === 'approved'
              ? 'This is the plan the treating dentist sealed. An approved plan is superseded, never unpicked.'
              : 'This file is named as the plan on a case. Take it off the plan first.',
            code: 'IN_USE',
          });
        }
      }

      // The bytes go, on an expiry and on a withdrawal alike. The record
      // stays either way: what was uploaded, by whom and when is part of the
      // case history, and 21 CFR 11.10(e) is explicit that a change must not
      // obscure what was recorded before it. So the row says a file was
      // uploaded and taken back, and why — which is more than a deletion
      // would have said, and is the point.
      if (req.body.to === 'expired' || req.body.to === 'withdrawn') {
        await req.files.remove(found._id).catch(() => {});
      }

      const updated = await req.db.update('files', { _id: found._id }, {
        ...out.patch,
        ...(req.body.to === 'expired' || req.body.to === 'withdrawn'
          ? { bytes_removed_at: new Date() } : {}),
        ...(req.body.to === 'held' ? { hold_reason: req.body.reason } : {}),
        updated_at: new Date(),
        updated_by: req.user.id,
      });

      await req.audit(out.audit.action, 'file', found.filename, {
        before: out.audit.before, after: out.audit.after, reason: req.body.reason,
      });
      res.json(req.redact(updated));
    } catch (e) { next(e); }
  });

  return r;
}
