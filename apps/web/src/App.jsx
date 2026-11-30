// The whole front end.
//
// It holds no copy of the role list, the states, the modules or the menu.
// All of that arrives from /api/me, which is built from the spine. So there
// is nothing here to drift: change a role in constants.js and this follows on
// the next page load, with no front-end release.
//
// Three things follow from that, and they are the reason it is worth doing:
//
//   the menu cannot offer a screen the API would refuse
//   a module in the plan but not in the code is shown as a named gap
//   a refusal is shown in the rule's own words, not a second wording here

import { useCallback, useEffect, useMemo, useState } from 'react';
import { get, post, setTokens, setSignOutHandler, hasSession, refresh } from './api.js';

const AREA_NAMES = {
  access: 'Access', partners: 'Partners', leads: 'Leads', sales: 'Sales',
  cases: 'Cases', approval: 'Approval', production: 'Production',
  quality: 'Quality', stock: 'Stock', dispatch: 'Dispatch',
  money: 'Money', support: 'Support',
};

const MASK = '••••';

const words = (s) => String(s ?? '').replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());

// DD-MM-YYYY, the house standard, everywhere a date is shown.
const date = (v) => {
  if (!v) return '—';
  const d = new Date(v);
  if (Number.isNaN(+d)) return '—';
  const p = (n) => String(n).padStart(2, '0');
  return `${p(d.getDate())}-${p(d.getMonth() + 1)}-${d.getFullYear()}`;
};

// Whole rupees, Indian digit grouping. Money arrives as paise.
const rupees = (paise) => {
  if (paise === MASK) return MASK;
  if (paise === null || paise === undefined) return '—';
  return `₹${Math.round(paise / 100).toLocaleString('en-IN')}`;
};

const Cell = ({ value }) =>
  value === MASK ? <span className="masked" title="Not yours to see">{MASK}</span> : <>{value ?? '—'}</>;

// ---------------------------------------------------------------------------

export default function App() {
  const [me, setMe] = useState(null);
  const [booting, setBooting] = useState(true);
  const [screen, setScreen] = useState(null);

  const signOut = useCallback(() => {
    setTokens(null);
    setMe(null);
    setScreen(null);
  }, []);

  useEffect(() => { setSignOutHandler(signOut); }, [signOut]);

  // An open tab that still holds a refresh token comes back signed in.
  useEffect(() => {
    (async () => {
      if (hasSession() && await refresh()) {
        try { setMe(await get('/me')); } catch { signOut(); }
      }
      setBooting(false);
    })();
  }, [signOut]);

  if (booting) return null;
  if (!me) return <SignIn onSignedIn={setMe} />;

  return <Shell me={me} screen={screen} onScreen={setScreen} onSignOut={signOut} />;
}

// ---------------------------------------------------------------------------

function SignIn({ onSignedIn }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState(null);

  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    setRefusal(null);
    try {
      const out = await post('/session/sign-in', { email, password });
      setTokens(out);
      if (out.must_change_password) {
        // A session on a temporary password can do exactly one thing.
        onSignedIn({ ...(await get('/me')), must_change_password: true });
        return;
      }
      onSignedIn(await get('/me'));
    } catch (err) {
      setRefusal(err.message);
      setBusy(false);
    }
  }

  return (
    <div className="signin">
      <form onSubmit={submit}>
        <div className="brand">
          AVMAligners
          <small>AVMSmiles · aligner operations</small>
        </div>

        <label htmlFor="email">Email</label>
        <input id="email" type="email" autoComplete="username" required
          value={email} onChange={(e) => setEmail(e.target.value)} />

        <label htmlFor="password">Password</label>
        <input id="password" type="password" autoComplete="current-password" required
          value={password} onChange={(e) => setPassword(e.target.value)} />

        <button className="wide" type="submit" disabled={busy}>
          {busy ? 'Signing in…' : 'Sign in'}
        </button>

        {refusal && <div className="refusal">{refusal}</div>}
      </form>
    </div>
  );
}

// ---------------------------------------------------------------------------

function Shell({ me, screen, onScreen, onSignOut }) {
  // The menu is grouped by area, in the spine's own order.
  const groups = useMemo(() => {
    const out = [];
    for (const m of me.menu) {
      let g = out.find((x) => x.area === m.area);
      if (!g) { g = { area: m.area, items: [] }; out.push(g); }
      g.items.push(m);
    }
    return out;
  }, [me.menu]);

  const current = screen ?? me.menu.find((m) => m.built) ?? me.menu[0];

  return (
    <div className="shell">
      <aside className="side">
        <div className="brand">
          AVMAligners
          <small>{me.release}</small>
        </div>

        <nav>
          {groups.map((g) => (
            <div key={g.area}>
              <div className="group">{AREA_NAMES[g.area] ?? words(g.area)}</div>
              {g.items.map((m) => (
                <button
                  key={m.key}
                  type="button"
                  className={`item${m.key === current?.key ? ' on' : ''}${m.built ? '' : ' gap'}`}
                  onClick={() => onScreen(m)}
                >
                  <span>{m.name}</span>
                  {!m.built && <span className="phase">Phase {m.phase}</span>}
                </button>
              ))}
            </div>
          ))}
        </nav>

        <div className="who">
          <b>{me.me.name}</b>
          <span>{me.me.role_name}</span>
          <button className="plain" type="button" onClick={onSignOut}>Sign out</button>
        </div>
      </aside>

      <main>
        {!current ? <Nothing />
          : !current.built ? <Gap module={current} />
            : current.key === 'M10' ? <Cases me={me} />
              : current.key === 'M05' ? <Partners me={me} />
                : current.key === 'M04' ? <People me={me} />
                  : current.key === 'M11' || current.key === 'M12' ? <Plans me={me} />
                    : current.key === 'M07' ? <Leads />
                      : current.key === 'M06' ? <PriceLists />
                        : current.key === 'M18' ? <Lots />
                          : current.key === 'M16' ? <Quality />
                            : <Gap module={current} />}
      </main>
    </div>
  );
}

function Nothing() {
  return (
    <>
      <h1>Nothing to show</h1>
      <p className="sub">This login has no screens yet.</p>
    </>
  );
}

/**
 * A module in the plan but not in the code. It says what it will be and which
 * phase it belongs to, because that is more use than an empty page and far
 * more use than hiding it until somebody writes it.
 */
function Gap({ module }) {
  return (
    <>
      <h1>{module.name}</h1>
      <p className="sub">{AREA_NAMES[module.area] ?? words(module.area)}</p>
      <div className="gapnote">
        <h2>Not built yet</h2>
        <p>This is planned for phase {module.phase}.</p>
        <p>
          It is listed here rather than hidden, so what is coming is visible
          without having to ask.
        </p>
      </div>
    </>
  );
}

// ---------------------------------------------------------------------------

function Cases({ me }) {
  const [rows, setRows] = useState(null);
  const [total, setTotal] = useState(0);
  const [refusal, setRefusal] = useState(null);

  const load = useCallback(async () => {
    setRefusal(null);
    try {
      const out = await get('/cases?limit=50');
      setRows(out.rows);
      setTotal(out.total);
    } catch (err) {
      setRefusal(err.message);
      setRows([]);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  return (
    <>
      <h1>Cases and records</h1>
      <p className="sub">
        {me.me.partner_id
          ? 'Your cases.'
          : `${total} case${total === 1 ? '' : 's'}.`}
      </p>

      {refusal && <div className="refusal">{refusal}</div>}

      <div className="card">
        <table>
          <thead>
            <tr>
              <th>Case</th>
              <th>Patient</th>
              <th>Supply</th>
              <th>State</th>
              <th className="num">Value</th>
              <th>Created</th>
            </tr>
          </thead>
          <tbody>
            {rows?.map((c) => (
              <tr key={c.ref}>
                <td className="ref">{c.ref}</td>
                <td><Cell value={c.patient_name} /></td>
                <td>{words(c.supply_type)}</td>
                <td><span className="state">{words(c.state)}</span></td>
                <td className="num">
                  {c.cost_paise === MASK
                    ? <span className="masked">{MASK}</span>
                    : rupees(c.cost_paise)}
                </td>
                <td>{date(c.created_at)}</td>
              </tr>
            ))}
          </tbody>
        </table>

        {rows && rows.length === 0 && !refusal && (
          <div className="empty">No cases yet.</div>
        )}
      </div>
    </>
  );
}

// ---------------------------------------------------------------------------

/** A list that loads itself and shows a refusal in the rule's own words. */
function useRows(path) {
  const [state, setState] = useState({ rows: null, total: 0, refusal: null });

  useEffect(() => {
    let live = true;
    get(path)
      .then((out) => live && setState({ rows: out.rows, total: out.total, refusal: null }))
      .catch((err) => live && setState({ rows: [], total: 0, refusal: err.message }));
    return () => { live = false; };
  }, [path]);

  return state;
}

function Table({ head, children }) {
  return (
    <div className="card">
      <table>
        <thead><tr>{head.map((h) => <th key={h.label} className={h.num ? 'num' : undefined}>{h.label}</th>)}</tr></thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}

function Partners({ me }) {
  const { rows, total, refusal } = useRows('/partners?limit=50');

  const TYPE = {
    distributor: 'Distributor',
    channel_partner: 'Channel partner',
    oem: 'OEM partner',
  };

  return (
    <>
      <h1>Channel partner accounts</h1>
      <p className="sub">
        {me.me.partner_id ? 'Your account.' : `${total} account${total === 1 ? '' : 's'}.`}
        {' '}Distributor, channel partner and OEM partner are one account under three names.
      </p>

      {refusal && <div className="refusal">{refusal}</div>}

      <Table head={[
        { label: 'Code' }, { label: 'Name' }, { label: 'Type' },
        { label: 'Territory' }, { label: 'State' }, { label: 'Credit limit', num: true },
      ]}>
        {rows?.map((p) => (
          <tr key={p.ref}>
            <td className="ref">{p.ref}</td>
            <td>
              {p.name}
              {p.white_label && <span className="phase" style={{ marginLeft: 8 }}>White label</span>}
            </td>
            <td>{TYPE[p.type] ?? words(p.type)}</td>
            <td>{p.territory ? words(p.territory) : '—'}</td>
            <td><span className="state">{words(p.state)}</span></td>
            <td className="num">
              {p.credit_limit_paise === MASK
                ? <span className="masked">{MASK}</span>
                : rupees(p.credit_limit_paise)}
            </td>
          </tr>
        ))}
      </Table>

      {rows && rows.length === 0 && !refusal && <div className="empty">No accounts yet.</div>}
    </>
  );
}

function People() {
  const [tab, setTab] = useState('patients');
  const patients = useRows('/patients?limit=50');
  const dentists = useRows('/dentists?limit=50');
  const shown = tab === 'patients' ? patients : dentists;

  return (
    <>
      <h1>Dentists and patients</h1>
      <p className="sub">
        Records, not logins. Neither a dentist nor a patient ever signs in here.
      </p>

      <div className="row" style={{ marginBottom: 14 }}>
        <button type="button" className={tab === 'patients' ? '' : 'plain'}
          onClick={() => setTab('patients')}>Patients</button>
        <button type="button" className={tab === 'dentists' ? '' : 'plain'}
          onClick={() => setTab('dentists')}>Dentists</button>
      </div>

      {shown.refusal && <div className="refusal">{shown.refusal}</div>}

      {tab === 'patients' ? (
        <Table head={[
          { label: 'Patient' }, { label: 'Name' }, { label: 'Age', num: true },
          { label: 'Guardian' }, { label: 'Consent' }, { label: 'State' },
        ]}>
          {patients.rows?.map((p) => (
            <tr key={p.ref}>
              <td className="ref">{p.ref}</td>
              <td>
                {p.state === 'erased'
                  ? <span className="masked">Erased on request</span>
                  : <Cell value={p.patient_name} />}
              </td>
              <td className="num"><Cell value={p.patient_age} /></td>
              <td><Cell value={p.guardian_name} /></td>
              <td>{p.consent ? 'Recorded' : '—'}</td>
              <td><span className="state">{words(p.state)}</span></td>
            </tr>
          ))}
        </Table>
      ) : (
        <Table head={[
          { label: 'Dentist' }, { label: 'Name' }, { label: 'Registration' },
          { label: 'Clinic' }, { label: 'City' }, { label: 'State' },
        ]}>
          {dentists.rows?.map((d) => (
            <tr key={d.ref}>
              <td className="ref">{d.ref}</td>
              <td>{d.name}</td>
              <td>{d.registration_number ?? '—'}</td>
              <td>{d.clinic ?? '—'}</td>
              <td>{d.city ?? '—'}</td>
              <td><span className="state">{words(d.state)}</span></td>
            </tr>
          ))}
        </Table>
      )}

      {shown.rows && shown.rows.length === 0 && !shown.refusal && (
        <div className="empty">Nothing here yet.</div>
      )}
    </>
  );
}

// ---------------------------------------------------------------------------

/**
 * Treatment plans and the approval queue.
 *
 * The one column that matters is Approval: a plan marked approved whose
 * sealed approval no longer matches it is the most important thing anybody
 * on this screen could be told, so it is said in words and in red rather
 * than left for them to work out.
 */
function Plans({ me }) {
  const { rows, total, refusal } = useRows('/plans?limit=50');

  return (
    <>
      <h1>Treatment plans</h1>
      <p className="sub">
        {total} plan{total === 1 ? '' : 's'}.
        {' '}Nothing is made for a patient without an approval, and an approved plan is never edited.
      </p>

      {refusal && <div className="refusal">{refusal}</div>}

      <Table head={[
        { label: 'Case' }, { label: 'Version', num: true }, { label: 'State' },
        { label: 'Upper', num: true }, { label: 'Lower', num: true }, { label: 'Approval' },
      ]}>
        {rows?.map((p) => (
          <tr key={p._id}>
            <td className="ref">{p.case_id}</td>
            <td className="num">{p.version ?? 1}</td>
            <td><span className="state">{words(p.state)}</span></td>
            <td className="num"><Cell value={p.upper_count} /></td>
            <td className="num"><Cell value={p.lower_count} /></td>
            <td>
              {p.state !== 'approved'
                ? <span className="masked">—</span>
                : p.approval_id
                  ? <span className="state">Sealed</span>
                  : <b style={{ color: 'var(--red)' }}>No sealed approval</b>}
            </td>
          </tr>
        ))}
      </Table>

      {rows && rows.length === 0 && !refusal && (
        <div className="empty">
          {me.me.role === 'orthodontist' ? 'Nothing waiting for approval.' : 'No plans yet.'}
        </div>
      )}
    </>
  );
}

function Leads() {
  const { rows, total, refusal } = useRows('/leads?limit=50');

  return (
    <>
      <h1>Enquiries and leads</h1>
      <p className="sub">
        {total} lead{total === 1 ? '' : 's'}.
        {' '}A lead leaves this list once it is accepted by a sales owner.
      </p>

      {refusal && <div className="refusal">{refusal}</div>}

      <Table head={[
        { label: 'Name' }, { label: 'City' }, { label: 'Source' },
        { label: 'State' }, { label: 'Calls', num: true }, { label: 'Follow up' },
      ]}>
        {rows?.map((l) => (
          <tr key={l._id}>
            <td><b>{l.name}</b></td>
            <td>{l.city ?? '—'}</td>
            <td>{l.campaign_tag ?? l.source ?? '—'}</td>
            <td><span className="state">{words(l.state)}</span></td>
            <td className="num">{l.call_outcomes?.length ?? 0}</td>
            <td>{l.next_follow_up ? date(l.next_follow_up) : '—'}</td>
          </tr>
        ))}
      </Table>

      {rows && rows.length === 0 && !refusal && <div className="empty">Nothing to call.</div>}
    </>
  );
}

function PriceLists() {
  const { rows, total, refusal } = useRows('/price-lists?limit=50');

  return (
    <>
      <h1>Price lists</h1>
      <p className="sub">
        {total} list{total === 1 ? '' : 's'}.
        {' '}A live list is never edited. A new price takes a new list, and the old one is superseded.
      </p>

      {refusal && <div className="refusal">{refusal}</div>}

      <Table head={[
        { label: 'List' }, { label: 'Customer' }, { label: 'Supply' },
        { label: 'In force from' }, { label: 'Products', num: true }, { label: 'State' },
      ]}>
        {rows?.map((p) => (
          <tr key={p._id}>
            <td><b>{p.name}</b></td>
            <td>{words(p.customer_type)}</td>
            <td>{words(p.supply_type)}</td>
            <td>{date(p.in_force_from)}</td>
            <td className="num">{p.rates?.length ?? 0}</td>
            <td><span className="state">{words(p.state)}</span></td>
          </tr>
        ))}
      </Table>

      {rows && rows.length === 0 && !refusal && <div className="empty">No price lists yet.</div>}
    </>
  );
}

// ---------------------------------------------------------------------------

function Lots() {
  const { rows, total, refusal } = useRows('/lots?limit=50');

  return (
    <>
      <h1>Stock and material lots</h1>
      <p className="sub">
        {total} lot{total === 1 ? '' : 's'}, oldest first, so the one nearest its
        expiry is issued next. A lot is never deleted — a tray made from it is in
        somebody&apos;s mouth for eighteen months.
      </p>

      {refusal && <div className="refusal">{refusal}</div>}

      <Table head={[
        { label: 'Lot' }, { label: 'Item' }, { label: 'Supplier' },
        { label: 'Left', num: true }, { label: 'Certificate' }, { label: 'State' },
      ]}>
        {rows?.map((l) => (
          <tr key={l.ref}>
            <td className="ref">{l.ref}</td>
            <td>{l.item}</td>
            <td>{l.supplier}</td>
            <td className="num">{l.quantity_left ?? 0} {l.unit}</td>
            <td>
              {l.test_certificate
                ? 'On file'
                : <b style={{ color: 'var(--red)' }}>Missing</b>}
            </td>
            <td><span className="state">{words(l.state)}</span></td>
          </tr>
        ))}
      </Table>

      {rows && rows.length === 0 && !refusal && <div className="empty">No lots yet.</div>}
    </>
  );
}

function Quality() {
  const { rows, total, refusal } = useRows('/quality?limit=50');

  return (
    <>
      <h1>Quality check</h1>
      <p className="sub">
        {total} result{total === 1 ? '' : 's'}. Quality Check passes or rejects
        every set, and nobody else may — at any level.
      </p>

      {refusal && <div className="refusal">{refusal}</div>}

      <Table head={[
        { label: 'Set' }, { label: 'Result' }, { label: 'Defect' },
        { label: 'Inspector' }, { label: 'When' },
      ]}>
        {rows?.map((q) => (
          <tr key={q._id}>
            <td className="ref">{q.set_id}</td>
            <td>
              {q.result === 'pass'
                ? <span className="state">Pass</span>
                : <b style={{ color: 'var(--red)' }}>{words(q.result)}</b>}
            </td>
            <td>{q.defect ?? '—'}</td>
            <td>{q.actor_name ?? q.actor_id}</td>
            <td>{date(q.at)}</td>
          </tr>
        ))}
      </Table>

      {rows && rows.length === 0 && !refusal && (
        <div className="empty">Nothing checked yet.</div>
      )}
    </>
  );
}
