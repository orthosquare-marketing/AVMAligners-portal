// The two screens that manage who may do what.
//
// Users (M01): adding somebody, changing a role, deactivating, and the
// grants that widen one person's access beyond their role.
// Permissions (M02): the matrix — every role against every module.
//
// Both write. Every refusal shown here is the rule's own sentence, taken
// from the server: the screen never invents a second wording, because the
// person reading it needs the reason, not a paraphrase.

import React, { useEffect, useState } from 'react';

import { get, post } from '../api.js';
import { t, roleName, moduleName, areaName } from '../i18n/active.js';
import { AskLine, Done, Field, Opened, Refusal, Search, Table, state, useBrowse, useRows } from '../common.jsx';

const LEVEL_WORD = { 0: 'ui.levelNone', 1: 'ui.levelView', 2: 'ui.levelEdit', 3: 'ui.levelFull' };
const levelWord = (n) => t(LEVEL_WORD[n] ?? 'ui.levelNone');

// ---------------------------------------------------------------------------
// M01 · Users
// ---------------------------------------------------------------------------

export function Users({ me }) {
  // Searchable and sortable. `users: ['name', 'email', 'role']` has been in
  // SEARCHABLE all along; this screen simply never asked for it, which on a
  // list of twenty-odd logins is the difference between finding somebody and
  // reading every row.
  const browse = useBrowse('/users', { sort: 'name', dir: 'asc' });
  const { rows, total, refusal, reload } = browse;
  const [adding, setAdding] = useState(false);
  const [managing, setManaging] = useState(null);
  const [note, setNote] = useState(null);

  // Only somebody who may create users is offered the button. The server
  // refuses either way; showing a control that always refuses is a worse
  // way to say the same thing.
  const mayManage = me?.menu?.some((m) => m.key === 'M01');

  return (
    <>
      <h1>{t('module.M01')}</h1>
      <p className="sub">
        {total} {total === 1 ? t('ui.login') : t('ui.logins')}. {t('ui.nobodyDeleted')}
      </p>

      <Refusal>{refusal}</Refusal>

      <Search
        value={browse.q}
        onChange={browse.setQ}
        onClear={browse.clear}
        forgave={browse.forgave}
        hint={t('ui.searchUsersOn')}
      />
      <Done>{note}</Done>

      {mayManage && !adding && (
        <div className="row mt">
          <button type="button" onClick={() => { setAdding(true); setNote(null); }}>
            {t('ui.addUser')}
          </button>
        </div>
      )}

      {adding && (
        <AddUser
          onDone={(message) => { setAdding(false); setNote(message); reload(); }}
          onCancel={() => setAdding(false)}
        />
      )}

      <div className="mt">
        <Table
          browse={browse}
          head={[
            { label: 'Name', key: 'name' }, { label: 'Email', key: 'email' },
            { label: 'Role', key: 'role' },
            { label: 'Access' }, { label: 'State' }, { label: 'Action' },
          ]}
        >
          {rows?.map((u) => (
            <tr key={u._id}>
              <td><b>{u.name}</b></td>
              <td>{u.email}</td>
              <td>{roleName(u.role)}</td>
              <td>
                {u.grants?.length
                  ? <span className="grantcount">{u.grants.length} {t('ui.extraAccess')}</span>
                  : <span className="muted">{t('ui.roleOnly')}</span>}
              </td>
              <td>{state(u.state)}</td>
              <td>
                {mayManage && (
                  <button
                    type="button"
                    className="plain small"
                    onClick={() => setManaging(managing === u._id ? null : u._id)}
                  >
                    {managing === u._id ? t('ui.close') : t('ui.manage')}
                  </button>
                )}
              </td>
            </tr>
          ))}
        </Table>
      </div>

      {rows && rows.length === 0 && !refusal && <div className="empty">{t('ui.nothingYet')}</div>}

      {managing && (
        <Opened what={managing}>
          <ManageUser
            user={rows.find((u) => u._id === managing)}
            me={me}
            onChanged={(message) => { setNote(message); reload(); }}
            onClose={() => setManaging(null)}
          />
        </Opened>
      )}
    </>
  );
}

/**
 * Adding a login.
 *
 * The temporary password comes back once, in the response, and is shown
 * once. There is nowhere to look it up afterwards, so the screen says so
 * plainly rather than letting somebody assume they can find it later.
 */
function AddUser({ onDone, onCancel }) {
  const [form, setForm] = useState({
    name: '', email: '', role: '', partner_id: '', territories: '', stations: '',
  });
  const [roles, setRoles] = useState([]);
  const [partners, setPartners] = useState([]);
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState(null);
  const [made, setMade] = useState(null);

  useEffect(() => {
    get('/roles').then((r) => setRoles(r.logins ?? [])).catch(() => {});
    get('/partners?limit=100').then((r) => setPartners(r.rows ?? [])).catch(() => {});
  }, []);

  const chosen = roles.find((r) => r.key === form.role);
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });

  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    setRefusal(null);
    try {
      const body = {
        name: form.name.trim(),
        email: form.email.trim(),
        role: form.role,
        partner_id: form.partner_id || null,
        territories: form.territories ? form.territories.split(',').map((s) => s.trim()).filter(Boolean) : [],
        stations: form.stations ? form.stations.split(',').map((s) => s.trim()).filter(Boolean) : [],
      };
      const out = await post('/users', body);
      setMade(out);
    } catch (err) {
      setRefusal(err.message);
    } finally {
      setBusy(false);
    }
  }

  if (made) {
    return (
      <div className="panel mt">
        <h2>{t('ui.userAdded')}</h2>
        <p className="sub">{made.user?.email}</p>
        <div className="secret">
          <span className="secretlabel">{t('ui.temporaryPassword')}</span>
          <code>{made.temporary_password}</code>
        </div>
        <p className="hint">{t('ui.passwordOnce')}</p>
        <div className="row mt">
          <button type="button" onClick={() => onDone(`${made.user?.email} ${t('ui.wasAdded')}`)}>
            {t('ui.done')}
          </button>
        </div>
      </div>
    );
  }

  return (
    <form className="panel mt" onSubmit={submit}>
      <h2>{t('ui.addUser')}</h2>

      <Field label={t('col.name')} htmlFor="new-name">
        <input id="new-name" required value={form.name} onChange={set('name')} />
      </Field>

      <Field label={t('col.email')} htmlFor="new-email">
        <input id="new-email" type="email" required value={form.email} onChange={set('email')} />
      </Field>

      <Field label={t('col.role')} htmlFor="new-role">
        <select id="new-role" required value={form.role} onChange={set('role')}>
          <option value="">—</option>
          {roles.map((r) => (
            <option key={r.key} value={r.key}>{roleName(r.key)}</option>
          ))}
        </select>
      </Field>

      {/* A login whose scope is empty sees nothing at all, because scope
          fails closed. The server refuses it; this asks for it first. */}
      {chosen?.scope === 'partner' && (
        <Field label={t('col.partner')} htmlFor="new-partner" hint={t('ui.partnerNeeded')}>
          <select id="new-partner" required value={form.partner_id} onChange={set('partner_id')}>
            <option value="">—</option>
            {partners.map((p) => (
              <option key={p._id} value={p._id}>{p.name}</option>
            ))}
          </select>
        </Field>
      )}

      {chosen?.scope === 'territory' && (
        <Field label={t('ui.territories')} htmlFor="new-territories" hint={t('ui.commaSeparated')}>
          <input id="new-territories" required value={form.territories} onChange={set('territories')} />
        </Field>
      )}

      {chosen?.scope === 'station' && (
        <Field label={t('ui.stations')} htmlFor="new-stations" hint={t('ui.commaSeparated')}>
          <input id="new-stations" required value={form.stations} onChange={set('stations')} />
        </Field>
      )}

      <Refusal>{refusal}</Refusal>

      <div className="row mt">
        <button type="submit" disabled={busy}>{busy ? t('ui.saving') : t('ui.addUser')}</button>
        <button type="button" className="plain" onClick={onCancel}>{t('ui.cancel')}</button>
      </div>
    </form>
  );
}

/**
 * One person: their role, whether they are active, and what they can reach
 * beyond the role.
 */
function ManageUser({ user, me, onChanged, onClose }) {
  const [access, setAccess] = useState(null);
  const [refusal, setRefusal] = useState(null);
  const [busy, setBusy] = useState(false);
  // Turning a login off needs a reason, asked on the page (07-12-2026).
  const [wants, setWants] = useState(false);

  const load = () => get(`/users/${user._id}/access`).then(setAccess).catch((e) => setRefusal(e.message));
  useEffect(() => { load(); }, [user._id]);

  const act = async (fn, message) => {
    setBusy(true);
    setRefusal(null);
    try {
      await fn();
      await load();
      onChanged(message);
    } catch (err) {
      setRefusal(err.message);
    } finally {
      setBusy(false);
    }
  };

  // What the record's own state allows. An invitation can be withdrawn, an
  // active login turned off, a disabled one turned back on — and nothing
  // else is offered, so the screen never shows a button that refuses.
  const nextState = { active: 'disabled', disabled: 'active', invited: 'disabled' }[user.state];
  const actionWord = {
    active: 'ui.deactivate', disabled: 'ui.reactivate', invited: 'ui.withdrawInvitation',
  }[user.state];
  const saidWord = {
    active: 'ui.deactivated', disabled: 'ui.reactivated', invited: 'ui.invitationWithdrawn',
  }[user.state];

  return (
    <div className="panel mt">
      <div className="panelhead">
        <div>
          <h2>{user.name}</h2>
          <p className="sub">{user.email} · {roleName(user.role)}</p>
        </div>
        <button type="button" className="plain small" onClick={onClose}>{t('ui.close')}</button>
      </div>

      <Refusal>{refusal}</Refusal>

      <ChangeRole user={user} onAct={act} busy={busy} />

      <ResetPassword user={user} busy={busy} onRefused={setRefusal} />

      <div className="row mt">
        {nextState && (
          <button
            type="button"
            className="plain"
            disabled={busy}
            onClick={() => setWants(true)}
          >
            {t(actionWord)}
          </button>
        )}
        {/* Nobody is deleted. The audit trail keeps every action under that
            name, so a login is turned off rather than removed. */}
        <span className="hint">{t('ui.neverDeleted')}</span>
      </div>

      {wants && nextState && (
        <AskLine
          label={t('ui.reasonPrompt')}
          hint={t('ui.reasonHint')}
          cta={t(saidWord)}
          busy={busy}
          onCancel={() => setWants(false)}
          onDone={(reason) => {
            if (reason.length < 5) return;
            setWants(false);
            act(
              () => post(`/users/${user._id}/state`, { to: nextState, reason }),
              t(saidWord),
            );
          }}
        />
      )}

      {access && <Grants user={user} access={access} onAct={act} busy={busy} />}
    </div>
  );
}

/**
 * Reset somebody's password.
 *
 * The new password is shown here and nowhere else, ever again — it is not
 * stored and cannot be looked up — so it is put on the screen plainly, with a
 * copy button and a warning, rather than in a toast that slides away while
 * somebody is still reaching for a pen.
 *
 * A disabled login is not offered the button at all: the server refuses it,
 * and the reason is printed where the button would have been.
 */
function ResetPassword({ user, busy, onRefused }) {
  const [reason, setReason] = useState('');
  const [issued, setIssued] = useState(null);
  const [working, setWorking] = useState(false);
  const [copied, setCopied] = useState(false);

  const ready = reason.trim().length >= 5;
  const off = user.state === 'disabled';

  return (
    <div className="subpanel">
      <h3>{t('ui.resetPassword')}</h3>
      <p className="sub">{t('ui.resetPasswordExplained')}</p>

      {off ? (
        <p className="hint">{t('ui.resetNeedsActive')}</p>
      ) : issued ? (
        <div className="step">
          {/* Said once. After this panel closes it is gone for good. */}
          <p className="sub">{t('ui.resetDone')}</p>
          <p className="big mono" data-testid="temp-password">{issued}</p>
          <div className="row">
            <button
              type="button"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(issued);
                  setCopied(true);
                } catch {
                  // Some browsers refuse the clipboard. The password is on
                  // the screen either way, which is what matters.
                  setCopied(false);
                }
              }}
            >
              {copied ? t('ui.copied') : t('ui.copy')}
            </button>
            <button type="button" className="plain" onClick={() => { setIssued(null); setCopied(false); }}>
              {t('ui.done')}
            </button>
          </div>
          <p className="hint">{t('ui.resetSaidOnce')}</p>
        </div>
      ) : (
        <>
          <Field label={t('col.reason')} htmlFor="reset-reason">
            <input id="reset-reason" value={reason} onChange={(e) => setReason(e.target.value)} />
          </Field>
          <div className="row">
            <button
              type="button"
              disabled={busy || working || !ready}
              onClick={async () => {
                setWorking(true);
                try {
                  const out = await post(`/users/${user._id}/password-reset`, {
                    reason: reason.trim(),
                  });
                  setReason('');
                  setIssued(out.temporary_password);
                  onRefused(null);
                } catch (err) {
                  onRefused(err.message);
                } finally {
                  setWorking(false);
                }
              }}
            >
              {t('ui.resetPassword')}
            </button>
            {!ready && <span className="hint">{t('ui.resetNeedsReason')}</span>}
          </div>
        </>
      )}
    </div>
  );
}

function ChangeRole({ user, onAct, busy }) {
  const [roles, setRoles] = useState([]);
  const [role, setRole] = useState(user.role);
  const [reason, setReason] = useState('');

  useEffect(() => { get('/roles').then((r) => setRoles(r.logins ?? [])).catch(() => {}); }, []);

  const changed = role !== user.role;

  return (
    <div className="subpanel">
      <h3>{t('ui.changeRole')}</h3>
      <div className="formrow">
        <select value={role} onChange={(e) => setRole(e.target.value)} aria-label={t('col.role')}>
          {roles.map((r) => <option key={r.key} value={r.key}>{roleName(r.key)}</option>)}
        </select>
        <input
          placeholder={t('ui.reason')}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          aria-label={t('ui.reason')}
        />
        <button
          type="button"
          disabled={busy || !changed || reason.trim().length < 5}
          onClick={() => onAct(
            () => post(`/users/${user._id}/role`, { role, reason: reason.trim() }),
            t('ui.roleChanged'),
          )}
        >
          {t('ui.save')}
        </button>
      </div>
      <p className="hint">{t('ui.roleReasonHint')}</p>
    </div>
  );
}

/**
 * Access beyond the role.
 *
 * Every module is listed with what this person can reach and where it comes
 * from, because the useful question is not "what have we granted" but "what
 * can she actually do, and why".
 */
function Grants({ user, access, onAct, busy }) {
  const [module, setModule] = useState('');
  const [level, setLevel] = useState('view');
  const [reason, setReason] = useState('');

  const granted = access.modules.filter((m) => m.from === 'grant');
  // Only modules the role does not already cover, and only those this
  // person's own scope reaches. A grant on records they can never see
  // raises the capability and shows them an empty screen, so the server
  // refuses it — and a choice that is always refused does not belong in
  // the list at all.
  const offerable = access.modules.filter((m) => (
    m.from === 'role' && m.level < 2 && m.area !== 'access' && m.reachable !== false
  ));
  const outOfReach = access.modules.filter((m) => (
    m.from === 'role' && m.level < 2 && m.area !== 'access' && m.reachable === false
  )).length;

  return (
    <div className="subpanel">
      <h3>{t('ui.extraAccess')}</h3>
      <p className="hint">{t('ui.grantExplainer')}</p>
      {outOfReach > 0 && (
        <p className="hint">
          {outOfReach} {t('ui.outOfReachModules')}
        </p>
      )}

      {granted.length > 0 && (
        <Table head={[{ label: 'Module' }, { label: 'Access' }, { label: 'Reason' }, { label: 'Action' }]}>
          {granted.map((m) => {
            const g = access.grants.find((x) => x.module === m.module);
            return (
              <tr key={m.module}>
                <td><b>{moduleName({ key: m.module })}</b><br /><span className="muted">{areaName(m.area)}</span></td>
                <td>{levelWord(m.level)}</td>
                <td className="muted">{g?.reason}</td>
                <td>
                  <button
                    type="button"
                    className="plain small"
                    disabled={busy}
                    onClick={() => onAct(
                      () => post(`/users/${user._id}/revoke`, { module: m.module }),
                      t('ui.grantRemoved'),
                    )}
                  >
                    {t('ui.revoke')}
                  </button>
                </td>
              </tr>
            );
          })}
        </Table>
      )}

      <div className="formrow mt">
        <select value={module} onChange={(e) => setModule(e.target.value)} aria-label={t('ui.module')}>
          <option value="">{t('ui.chooseModule')}</option>
          {offerable.map((m) => (
            <option key={m.module} value={m.module}>{moduleName({ key: m.module })}</option>
          ))}
        </select>
        <select value={level} onChange={(e) => setLevel(e.target.value)} aria-label={t('ui.access')}>
          <option value="view">{t('ui.levelView')}</option>
          <option value="edit">{t('ui.levelEdit')}</option>
        </select>
        <input
          placeholder={t('ui.reason')}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          aria-label={t('ui.reason')}
        />
        <button
          type="button"
          disabled={busy || !module || reason.trim().length < 5}
          onClick={() => onAct(
            () => post(`/users/${user._id}/grant`, { module, level, reason: reason.trim() }),
            t('ui.grantGiven'),
          )}
        >
          {t('ui.grant')}
        </button>
      </div>
      <p className="hint">{t('ui.grantNeverApproves')}</p>
    </div>
  );
}

// ---------------------------------------------------------------------------
// M02 · Roles and permissions
// ---------------------------------------------------------------------------

/**
 * The matrix.
 *
 * Read-only on purpose. What a role may do is the shape of the business and
 * belongs in the spine, where it is one file anybody can read and every
 * change is a release. The thing that bends for one person is the grant, and
 * that is on the user, where it carries a name and a reason.
 */
export function Permissions({ me }) {
  const [data, setData] = useState(null);
  const [refusal, setRefusal] = useState(null);
  const [role, setRole] = useState(null);

  useEffect(() => {
    get('/roles/matrix').then(setData).catch((e) => setRefusal(e.message));
  }, []);

  if (refusal) return (<><h1>{t('module.M02')}</h1><Refusal>{refusal}</Refusal></>);
  if (!data) return (<><h1>{t('module.M02')}</h1><p className="sub">{t('ui.loading')}</p></>);

  const shown = role ? data.roles.filter((r) => r.role === role) : data.roles;

  return (
    <>
      <h1>{t('module.M02')}</h1>
      <p className="sub">{t('ui.matrixExplainer')}</p>

      <div className="row mt">
        <select value={role ?? ''} onChange={(e) => setRole(e.target.value || null)} aria-label={t('col.role')}>
          <option value="">{t('ui.allRoles')}</option>
          {data.roles.map((r) => <option key={r.role} value={r.role}>{roleName(r.role)}</option>)}
        </select>
      </div>

      <div className="card mt matrix">
        <table>
          <thead>
            <tr>
              <th>{t('col.role')}</th>
              {data.modules.map((m) => (
                <th key={m.key} className="rotate" title={m.name}>
                  <span>{moduleName(m)}</span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {shown.map((r) => (
              <tr key={r.role}>
                <td className="rolecell"><b>{roleName(r.role)}</b></td>
                {data.modules.map((m) => {
                  const level = r.modules[m.key];
                  return (
                    <td key={m.key} className={`cell lvl${level}`} title={`${m.name} — ${levelWord(level)}`}>
                      {level === 0 ? '·' : levelWord(level)}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <p className="hint mt">{data.note}</p>

      {/* The matrix answers "what does a role get". The next question is
          always "and what about this one person", and it used to be answered
          on another screen, which is a screen nobody found. It is answered
          here as well now, on the same person's record either way. */}
      <CustomAccess me={me} />
    </>
  );
}

/**
 * Access for one person, on the screen where the question gets asked.
 *
 * This is the same grant the Users screen gives, against the same record and
 * the same five rules; only the way in is different.
 */
function CustomAccess({ me }) {
  const { rows } = useRows('/users?limit=200');
  const [id, setId] = useState('');
  const [access, setAccess] = useState(null);
  const [refusal, setRefusal] = useState(null);
  const [done, setDone] = useState(null);
  const [busy, setBusy] = useState(false);

  // Granting is a write in the access area, which is Admin and Super Admin.
  // Everybody else reads this screen and is told who to ask.
  // 2 is write. The front end takes the number from the menu rather than
  // importing the spine, so nothing about the rules ships to the browser.
  const mayGrant = (me?.menu?.find((m) => m.key === 'M02')?.level ?? 0) >= 2;
  const user = rows?.find((u) => u._id === id);

  const load = () => {
    if (!id) return Promise.resolve();
    return get(`/users/${id}/access`).then(setAccess).catch((e) => setRefusal(e.message));
  };
  useEffect(() => { setAccess(null); setRefusal(null); load(); }, [id]);

  const act = async (fn, message) => {
    setBusy(true);
    setRefusal(null);
    try {
      await fn();
      await load();
      setDone(message);
    } catch (err) {
      setRefusal(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="panel mt">
      <h2>{t('ui.customAccess')}</h2>
      <p className="sub">{t('ui.customAccessExplained')}</p>

      {!mayGrant && <p className="hint">{t('ui.onlyAdminGrants')}</p>}

      <div className="row mt">
        <select value={id} onChange={(e) => setId(e.target.value)} aria-label={t('ui.person')}>
          <option value="">{t('ui.choosePerson')}</option>
          {rows?.filter((u) => u.state !== 'disabled').map((u) => (
            <option key={u._id} value={u._id}>{u.name} — {roleName(u.role)}</option>
          ))}
        </select>
      </div>

      <Refusal>{refusal}</Refusal>
      <Done>{done}</Done>

      {user && access && mayGrant && (
        <Grants user={user} access={access} onAct={act} busy={busy} />
      )}
    </div>
  );
}
