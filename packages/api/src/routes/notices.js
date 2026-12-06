// The bell.
//
// Every notice a person has been sent, newest first, with a count of the
// unread ones. Not an area of the spine and not a module on the menu: it is
// the top-right corner of every screen, for every login, including the ones
// that hold no module at all.
//
// So it is not behind `authorize(area, verb)` — there is no area to name. It
// is behind `authenticate` and behind scope, and scope is the whole of the
// rule: `rules/scope.js` answers `notices` above the role switch, so
// `{ to_user_id: your id }` is the only query anybody can make, Super Admin
// included. Nobody reads anybody else's messages at any level.

import { Router } from 'express';

import { withScope } from '../middleware.js';

export function noticeRoutes() {
  const r = Router();
  r.use(withScope('notices'));

  /**
   * What I have been told.
   *
   * `unread=1` for the bell's own list; everything for the full page. The
   * count is of unread, because that is the number on the bell and counting
   * it from the rows is cheaper than keeping it anywhere.
   */
  r.get('/', async (req, res, next) => {
    try {
      const limit = Math.min(Number(req.query.limit) || 25, 100);
      const onlyUnread = req.query.unread === '1' || req.query.unread === 'true';

      const filter = onlyUnread ? { read_at: null } : {};
      const { rows, total } = await req.db.find(
        'notices', req.scoped(filter), { sort: { at: -1 }, limit },
      );

      // Counted, never kept. A stored unread count is the kind of second
      // copy that drifts the first time two tabs are open.
      const unread = await req.db.find('notices', req.scoped({ read_at: null }), { limit: 1000 });

      res.json({
        rows: rows.map((n) => ({
          _id: n._id,
          say: n.say,
          vars: n.vars ?? {},
          urgency: n.urgency,
          entity: n.entity,
          ref: n.ref,
          module: n.module,
          at: n.at,
          read_at: n.read_at,
          // Whether it went further than the bell, which is what the portal
          // can honestly say: a tick means the channel took it, not that
          // anybody read it.
          emailed: Boolean(n.emailed_at),
          whatsapped: Boolean(n.whatsapped_at),
        })),
        total,
        unread: unread.total ?? 0,
      });
    } catch (e) { next(e); }
  });

  /** Read one. */
  r.post('/:id/read', async (req, res, next) => {
    try {
      const updated = await req.db.update(
        'notices', req.scoped({ _id: req.params.id }), { read_at: new Date() },
      );
      // Scope answers this: a notice that is not yours is not found, never
      // refused, so nothing here tells you somebody else's notice exists.
      if (!updated) return res.status(404).json({ error: 'No such notice.' });
      res.json({ ok: true, read_at: updated.read_at });
    } catch (e) { next(e); }
  });

  /**
   * Read all of them.
   *
   * Not audited. An audit event per bell-clear would bury the trail that
   * matters under the one thing in the portal with no consequence for
   * anybody — and marking your own messages read changes no record and no
   * money. What *was sent* is already in the trail, written when it was
   * sent.
   */
  r.post('/read-all', async (req, res, next) => {
    try {
      const changed = await req.db.updateMany(
        'notices', req.scoped({ read_at: null }), { read_at: new Date() },
      );
      res.json({ ok: true, changed });
    } catch (e) { next(e); }
  });

  return r;
}
