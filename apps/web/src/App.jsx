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

// createElement, not a call. These screens are components with hooks of
// their own; calling SCREENS[key]({ me }) runs those hooks inside Shell's
// render, so switching between a screen that is in SCREENS and one that is
// not changes the hook order and React blanks the page.
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { get, post, setTokens, setSignOutHandler, hasSession, refresh } from './api.js';
import { LANGUAGES, storedLanguage, rememberLanguage, formatDate } from './i18n/index.js';
import { setActiveLanguage, t, words, stateWord, areaName, roleName, moduleName } from './i18n/active.js';
import { THEMES, storedTheme, applyTheme, watchSystemTheme } from './theme.js';

const MASK = '••••';



const date = formatDate;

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

  // Language and appearance are chosen before anybody signs in, because the
  // sign-in screen is the first thing a person reads and it should already
  // be in their language.
  const [language, setLanguage] = useState(() => {
    const code = storedLanguage();
    setActiveLanguage(code);
    return code;
  });
  const [theme, setTheme] = useState(() => {
    const chosen = storedTheme();
    applyTheme(chosen);
    return chosen;
  });

  // The translator is set before the state change, so the render that the
  // state change causes already uses the new language.
  const chooseLanguage = useCallback((code) => {
    setActiveLanguage(code);
    rememberLanguage(code);
    setLanguage(code);
  }, []);

  const chooseTheme = useCallback((next) => {
    applyTheme(next);
    setTheme(next);
  }, []);

  // While the choice is "match the device", follow it when it changes.
  const themeRef = React.useRef(theme);
  themeRef.current = theme;
  useEffect(() => watchSystemTheme(() => themeRef.current), []);

  const settings = { language, chooseLanguage, theme, chooseTheme };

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
  if (!me) return <SignIn onSignedIn={setMe} settings={settings} />;

  return (
    <Shell
      key={language}
      me={me}
      screen={screen}
      onScreen={setScreen}
      onSignOut={signOut}
      settings={settings}
    />
  );
}

// ---------------------------------------------------------------------------

/** The sun, the moon, and the device's own choice. */
const THEME_MARK = { system: '◐', light: '☀', dark: '☾' };

/**
 * Language and appearance.
 *
 * Three shapes of the same two choices. `compact` is the pair under a rule on
 * the sign-in card; `inline` is the pair in the phone's top bar, where there
 * is no room for labels and the control has to carry its own meaning; the
 * plain one is the pair in the menu.
 *
 * The ids differ per shape because two of these can be on the page at once —
 * the bar and the menu — and a repeated id makes a label point at the wrong
 * control.
 */
function Settings({ settings, compact, inline, idPrefix = 'set' }) {
  const { language, chooseLanguage, theme, chooseTheme } = settings;
  const lang = `${idPrefix}-language`;
  const mode = `${idPrefix}-theme`;

  return (
    <div className={`settings${compact ? ' compact' : ''}${inline ? ' inline' : ''}`}>
      {!inline && <label htmlFor={lang}>{t('ui.language')}</label>}
      <select
        id={lang}
        value={language}
        aria-label={t('ui.language')}
        title={t('ui.language')}
        onChange={(e) => chooseLanguage(e.target.value)}
      >
        {/* Each language names itself in its own script: a person scanning
            this list is looking for the shape of their own writing. */}
        {LANGUAGES.map((l) => (
          <option key={l.code} value={l.code}>{l.own}</option>
        ))}
      </select>

      {inline ? (
        // In the bar a list would show one truncated word, so appearance is
        // a single control that steps through the three settings. The label
        // says what the next tap does, which is what a person wants to know
        // before they tap it.
        <button
          type="button"
          className="plain mark"
          aria-label={`${t('ui.theme')}: ${t(`ui.theme${theme[0].toUpperCase()}${theme.slice(1)}`)}`}
          title={`${t('ui.theme')}: ${t(`ui.theme${theme[0].toUpperCase()}${theme.slice(1)}`)}`}
          onClick={() => chooseTheme(THEMES[(THEMES.indexOf(theme) + 1) % THEMES.length])}
        >
          {THEME_MARK[theme]}
        </button>
      ) : (
        <>
          <label htmlFor={mode}>{t('ui.theme')}</label>
          <select
            id={mode}
            value={theme}
            aria-label={t('ui.theme')}
            onChange={(e) => chooseTheme(e.target.value)}
          >
            {THEMES.map((x) => (
              <option key={x} value={x}>
                {t(`ui.theme${x[0].toUpperCase()}${x.slice(1)}`)}
              </option>
            ))}
          </select>
        </>
      )}
    </div>
  );
}

function SignIn({ onSignedIn, settings }) {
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
        <img className="logo" src="/logo.png" alt="AVMAligners — Invisible &amp; Sleek" />
        <div className="brand">
          {t('ui.alignerOperations')}
          <small>{t('ui.signInToContinue')}</small>
        </div>

        <label htmlFor="email">{t('ui.email')}</label>
        <input id="email" type="email" autoComplete="username" required
          value={email} onChange={(e) => setEmail(e.target.value)} />

        <label htmlFor="password">{t('ui.password')}</label>
        <input id="password" type="password" autoComplete="current-password" required
          value={password} onChange={(e) => setPassword(e.target.value)} />

        <button className="wide" type="submit" disabled={busy}>
          {busy ? t('ui.signingIn') : t('ui.signIn')}
        </button>

        {refusal && <div className="refusal">{refusal}</div>}

        <Settings settings={settings} compact idPrefix="signin" />
      </form>
    </div>
  );
}

// ---------------------------------------------------------------------------

function Shell({ me, screen, onScreen, onSignOut, settings }) {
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

  // On a phone the menu is a drawer. Twenty-five modules in a column is a
  // fine way to find things on a desk and a wall of text on a handset, where
  // the screen has to belong to the work and not to the list of work.
  const [menuOpen, setMenuOpen] = useState(false);

  // Picking something is the end of using the menu, so it closes itself.
  const go = (m) => { onScreen(m); setMenuOpen(false); };

  return (
    <div className={`shell${menuOpen ? ' menu-open' : ''}`}>
      <header className="topbar">
        <button
          className="plain burger"
          type="button"
          aria-label={menuOpen ? t('ui.closeMenu') : t('ui.openMenu')}
          aria-expanded={menuOpen}
          onClick={() => setMenuOpen((x) => !x)}
        >
          {menuOpen ? '✕' : '☰'}
        </button>
        <div className="brand">
          <img className="mark" src="/icon-192.png" alt="" />
          <span className="words">
            AVMAligners
            <small>{current ? moduleName(current) : me.release}</small>
          </span>
        </div>

        {/* On a phone these live in the bar, not only in the menu: changing
            the language should not require opening the list of modules. */}
        <Settings settings={settings} inline idPrefix="bar" />
      </header>

      {/* Tapping away from an open drawer closes it, which is what every
          phone does and what a thumb reaches for first. */}
      <div
        className="scrim"
        hidden={!menuOpen}
        onClick={() => setMenuOpen(false)}
        aria-hidden="true"
      />

      <aside className="side">
        <div className="brand">
          <img className="mark" src="/icon-192.png" alt="" />
          <span className="words">
            AVMAligners
            <small>{me.release}</small>
          </span>
        </div>

        <nav>
          {groups.map((g) => (
            <div key={g.area}>
              <div className="group">{areaName(g.area)}</div>
              {g.items.map((m) => (
                <button
                  key={m.key}
                  type="button"
                  className={`item${m.key === current?.key ? ' on' : ''}${m.built ? '' : ' gap'}`}
                  onClick={() => go(m)}
                >
                  <span>{moduleName(m)}</span>
                  {!m.built && <span className="phase">{t('ui.phase')} {m.phase}</span>}
                </button>
              ))}
            </div>
          ))}
        </nav>

        <div className="who">
          <b>{me.me.name}</b>
          <span>{roleName(me.me.role)}</span>
          <Settings settings={settings} idPrefix="side" />
          <button className="plain" type="button" onClick={onSignOut}>{t('ui.signOut')}</button>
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
                            : SCREENS[current.key]
                              ? React.createElement(SCREENS[current.key], { me, module: current })
                              : <NoScreen module={current} />}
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
 * A module that is built and has no screen yet.
 *
 * Distinct from Gap on purpose. Saying "not built yet" about something that
 * is built would be a lie told by the product about itself, and this portal
 * is meant to be the thing people trust about its own state.
 */
function NoScreen({ module }) {
  return (
    <>
      <h1>{moduleName(module)}</h1>
      <p className="sub">{areaName(module.area)}</p>
      <div className="gapnote">
        <h2>Built, but no screen yet</h2>
        <p>
          This module works and is reachable through the API. Nobody has needed
          a screen for it often enough to have built one.
        </p>
        <p>Ask, and it gets one.</p>
      </div>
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
      <h1>{moduleName(module)}</h1>
      <p className="sub">{areaName(module.area)}</p>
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
              <th>{col('Case')}</th>
              <th>{col('Patient')}</th>
              <th>{col('Supply')}</th>
              <th>{col('State')}</th>
              <th className="num">Value</th>
              <th>{col('Created')}</th>
            </tr>
          </thead>
          <tbody>
            {rows?.map((c) => (
              <tr key={c.ref}>
                <td className="ref">{c.ref}</td>
                <td><Cell value={c.patient_name} /></td>
                <td>{words(c.supply_type)}</td>
                <td><span className="state">{stateWord(c.state)}</span></td>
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
        <thead><tr>{head.map((h) => <th key={h.label} className={h.num ? 'num' : undefined}>{col(h.label)}</th>)}</tr></thead>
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
            <td><span className="state">{stateWord(p.state)}</span></td>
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
              <td><span className="state">{stateWord(p.state)}</span></td>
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
              <td><span className="state">{stateWord(d.state)}</span></td>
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
            <td><span className="state">{stateWord(p.state)}</span></td>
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
            <td><span className="state">{stateWord(l.state)}</span></td>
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
            <td><span className="state">{stateWord(p.state)}</span></td>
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
            <td><span className="state">{stateWord(l.state)}</span></td>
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

// ---------------------------------------------------------------------------
// The remaining screens.
//
// Each is a table over one endpoint. They are deliberately plain: the point
// of this release is that every module is reachable and shows the truth, not
// that each has a bespoke layout. A screen somebody uses every day earns
// more design than one they open twice a month, and nobody has used any of
// these yet.

const Simple = ({ title, sub, path, head, row, empty }) => function Screen({ module }) {
  const { rows, total, refusal } = useRows(path);
  return (
    <>
      {/* The module's own name, in the chosen language. The English title
          here is the fallback for a module the dictionary has not reached. */}
      <h1>{module ? moduleName(module) : title}</h1>
      <p className="sub">{typeof sub === 'function' ? sub(total) : sub}</p>
      {refusal && <div className="refusal">{refusal}</div>}
      <Table head={head}>{rows?.map(row)}</Table>
      {rows && rows.length === 0 && !refusal && <div className="empty">{empty}</div>}
    </>
  );
};

/** A column heading. `col.case`, `col.state` and the rest are in the
 *  dictionary; anything without a key keeps the English the screen gave. */
const col = (label) => t(`col.${String(label).toLowerCase().replace(/ /g, '_')}`, label);

const money = (v) => (v === MASK ? <span className="masked">{MASK}</span> : rupees(v));
const state = (v) => <span className="state">{stateWord(v)}</span>;

function Statements({ me }) {
  const [partner, setPartner] = useState(me.me.partner_id ?? null);
  const partners = useRows('/partners?limit=100');
  const [sheet, setSheet] = useState(null);
  const [refusal, setRefusal] = useState(null);

  useEffect(() => {
    if (!partner) return;
    setRefusal(null);
    get(`/statements/${partner}`)
      .then(setSheet)
      .catch((e) => { setRefusal(e.message); setSheet(null); });
  }, [partner]);

  return (
    <>
      <h1>Statements</h1>
      <p className="sub">
        Worked out from the registers every time it is asked for. Nothing is
        stored, so there is no closing balance that can disagree with the rows
        it came from.
      </p>

      {!me.me.partner_id && (
        <div className="row" style={{ marginBottom: 16 }}>
          {partners.rows?.map((p) => (
            <button key={p._id} type="button"
              className={partner === p._id ? '' : 'plain'}
              onClick={() => setPartner(p._id)}>
              {p.name}
            </button>
          ))}
        </div>
      )}

      {refusal && <div className="refusal">{refusal}</div>}

      {sheet && (
        <>
          <div className="card" style={{ marginBottom: 18, padding: '14px 16px' }}>
            <div className="row" style={{ gap: 28 }}>
              <div><b>Opening</b><div>{rupees(sheet.opening_paise)}</div></div>
              <div><b>Billed</b><div>{rupees(sheet.billed_paise)}</div></div>
              <div><b>Received</b><div>{rupees(sheet.received_paise)}</div></div>
              <div>
                <b>Closing</b>
                <div style={{ color: 'var(--indigo)', fontWeight: 700 }}>
                  {rupees(sheet.closing_paise)}
                </div>
              </div>
            </div>
          </div>

          <Table head={[
            { label: 'Date' }, { label: 'Reference' }, { label: 'Case' },
            { label: 'Billed', num: true }, { label: 'Received', num: true },
          ]}>
            {sheet.invoices.map((i) => (
              <tr key={i.ref}>
                <td>{date(i.at)}</td><td className="ref">{i.ref}</td>
                <td>{i.case_ref ?? '—'}</td>
                <td className="num">{rupees(i.amount_paise)}</td><td className="num">—</td>
              </tr>
            ))}
            {sheet.receipts.map((x) => (
              <tr key={x.ref}>
                <td>{date(x.at)}</td>
                <td className="ref">
                  {x.ref}{x.reverses && <span className="phase" style={{ marginLeft: 8 }}>reverses {x.reverses}</span>}
                </td>
                <td>{words(x.method)}</td>
                <td className="num">—</td>
                <td className="num">{rupees(x.amount_paise)}</td>
              </tr>
            ))}
          </Table>
        </>
      )}
    </>
  );
}

const SCREENS = {
  M23: Statements,

  M01: Simple({
    title: 'Sign-in and users', path: '/users?limit=100',
    sub: (n) => `${n} login${n === 1 ? '' : 's'}. Nobody is ever deleted — the audit trail keeps every action under that name.`,
    head: [{ label: 'Name' }, { label: 'Email' }, { label: 'Role' }, { label: 'Level', num: true }, { label: 'State' }],
    row: (u) => (
      <tr key={u._id}>
        <td><b>{u.name}</b></td><td>{u.email}</td><td>{roleName(u.role)}</td>
        <td className="num">{u.level}</td><td>{state(u.state)}</td>
      </tr>
    ),
    empty: 'No users.',
  }),

  M13: Simple({
    title: 'Print orders', path: '/print-orders?limit=50',
    sub: (n) => `${n} order${n === 1 ? '' : 's'}. None of them exists without a sealed approval behind it.`,
    head: [{ label: 'Case' }, { label: 'Arch' }, { label: 'Sets' }, { label: 'Type' }, { label: 'Needed by' }, { label: 'State' }],
    row: (o) => (
      <tr key={o._id}>
        <td className="ref">{o.case_id}</td><td>{words(o.arch)}</td>
        <td>{o.set_from}–{o.set_to}</td><td>{words(o.type)}</td>
        <td>{o.needed_by ? date(o.needed_by) : '—'}</td><td>{state(o.state)}</td>
      </tr>
    ),
    empty: 'Nothing to make.',
  }),

  M14: Simple({
    title: 'Batches and stations', path: '/batches?limit=50',
    sub: (n) => `${n} batch${n === 1 ? '' : 'es'}. Every set is scanned at every station, and the scan is never edited.`,
    head: [{ label: 'Batch' }, { label: 'Machine' }, { label: 'Station' }, { label: 'Rejects', num: true }, { label: 'Started' }, { label: 'State' }],
    row: (b) => (
      <tr key={b.ref}>
        <td className="ref">{b.ref}</td><td><Cell value={b.machine_id} /></td>
        <td>{b.station ?? '—'}</td>
        <td className="num">
          {b.reject_count > 0 ? <b style={{ color: 'var(--red)' }}>{b.reject_count}</b> : 0}
        </td>
        <td>{b.started_at ? date(b.started_at) : '—'}</td><td>{state(b.state)}</td>
      </tr>
    ),
    empty: 'Nothing running.',
  }),

  M15: Simple({
    title: 'Machines and calibration', path: '/machines?limit=50',
    sub: 'A machine past its calibration date cannot be used, and the portal refuses rather than warns.',
    head: [{ label: 'Machine' }, { label: 'Type' }, { label: 'Station' }, { label: 'Software' }, { label: 'Calibration due' }, { label: 'State' }],
    row: (m) => {
      const overdue = m.calibration_due && new Date(m.calibration_due) < new Date();
      return (
        <tr key={m.ref}>
          <td className="ref">{m.ref}</td><td>{words(m.type)}</td><td>{m.station ?? '—'}</td>
          <td>{m.software_version ?? '—'}</td>
          <td>
            {overdue
              ? <b style={{ color: 'var(--red)' }}>{date(m.calibration_due)} — overdue</b>
              : date(m.calibration_due)}
          </td>
          <td>{state(m.state)}</td>
        </tr>
      );
    },
    empty: 'No machines.',
  }),

  M17: Simple({
    title: 'Non-conformance', path: '/nonconformances?limit=50',
    sub: (n) => `${n} open or closed. A non-conformance closes only with evidence that the action worked.`,
    head: [{ label: 'Number' }, { label: 'What happened' }, { label: 'Cause' }, { label: 'Due' }, { label: 'Evidence', num: true }, { label: 'State' }],
    row: (nc) => (
      <tr key={nc.ref}>
        <td className="ref">{nc.ref}</td><td>{nc.what_happened}</td>
        <td>{nc.cause ?? '—'}</td><td>{nc.due_date ? date(nc.due_date) : '—'}</td>
        <td className="num">{nc.evidence?.length ?? 0}</td><td>{state(nc.state)}</td>
      </tr>
    ),
    empty: 'Nothing open.',
  }),

  M19: Simple({
    title: 'Purchase', path: '/purchase-orders?limit=50',
    sub: (n) => `${n} order${n === 1 ? '' : 's'}. Nothing is received against an order nobody approved.`,
    head: [{ label: 'Order' }, { label: 'Vendor' }, { label: 'Lines', num: true }, { label: 'Total', num: true }, { label: 'Delivery' }, { label: 'State' }],
    row: (po) => (
      <tr key={po.ref}>
        <td className="ref">{po.ref}</td><td><Cell value={po.vendor_name} /></td>
        <td className="num">{po.lines?.length ?? 0}</td>
        <td className="num">{money(po.total_paise)}</td>
        <td>{po.delivery_date ? date(po.delivery_date) : '—'}</td><td>{state(po.state)}</td>
      </tr>
    ),
    empty: 'Nothing on order.',
  }),

  M20: Simple({
    title: 'Boxes and packing', path: '/boxes?limit=50',
    sub: (n) => `${n} box${n === 1 ? '' : 'es'}. A box is not closed without a photograph of what went into it.`,
    head: [{ label: 'Box' }, { label: 'Sets' }, { label: 'Packaging' }, { label: 'Photo' }, { label: 'Waybill' }, { label: 'State' }],
    row: (b) => (
      <tr key={b.ref}>
        <td className="ref">{b.ref}</td><td>{b.set_from}–{b.set_to}</td>
        <td>{words(b.packaging_type)}</td>
        <td>{b.pack_photo ? 'On file' : <b style={{ color: 'var(--red)' }}>Missing</b>}</td>
        <td>{b.waybill ?? '—'}</td><td>{state(b.state)}</td>
      </tr>
    ),
    empty: 'Nothing packed.',
  }),

  M21: Simple({
    title: 'Consignments', path: '/consignments?limit=50',
    sub: (n) => `${n} consignment${n === 1 ? '' : 's'}. Delivered means proof of delivery, not a courier saying so.`,
    head: [{ label: 'Consignment' }, { label: 'Courier' }, { label: 'Waybill' }, { label: 'Picked up' }, { label: 'Delivered' }, { label: 'Proof' }],
    row: (c) => (
      <tr key={c.ref}>
        <td className="ref">{c.ref}</td><td>{c.courier}</td><td>{c.waybill}</td>
        <td>{c.picked_up_at ? date(c.picked_up_at) : '—'}</td>
        <td>{c.delivered_at ? date(c.delivered_at) : '—'}</td>
        <td>{c.proof_of_delivery ? 'On file' : '—'}</td>
      </tr>
    ),
    empty: 'Nothing in transit.',
  }),

  M22: Simple({
    title: 'Invoices and payments', path: '/invoices?limit=50',
    sub: (n) => `${n} invoice${n === 1 ? '' : 's'}. A line keeps the rate it was billed at, whatever the price list says today.`,
    head: [{ label: 'Invoice' }, { label: 'E-invoice' }, { label: 'Total', num: true }, { label: 'Paid', num: true }, { label: 'Due' }, { label: 'State' }],
    row: (i) => (
      <tr key={i.ref}>
        <td className="ref">{i.ref}</td>
        <td>{i.einvoice_number ?? <span className="masked">not filed</span>}</td>
        <td className="num">{money(i.total_paise)}</td>
        <td className="num">{money(i.paid_paise)}</td>
        <td>{i.due_date ? date(i.due_date) : '—'}</td><td>{state(i.state)}</td>
      </tr>
    ),
    empty: 'Nothing billed.',
  }),

  M24: Simple({
    title: 'Tickets', path: '/tickets?limit=50',
    sub: (n) => `${n} ticket${n === 1 ? '' : 's'}.`,
    head: [{ label: 'Ticket' }, { label: 'Type' }, { label: 'Subject' }, { label: 'Respond by' }, { label: 'State' }],
    row: (t) => (
      <tr key={t.ref}>
        <td className="ref">{t.ref}</td><td>{words(t.type)}</td><td>{t.subject}</td>
        <td>{t.respond_by ? date(t.respond_by) : '—'}</td><td>{state(t.state)}</td>
      </tr>
    ),
    empty: 'Nothing open.',
  }),

  M03: Simple({
    title: 'Audit trail', path: '/audit?limit=100',
    sub: 'Every action, with who did it and which release was running. Nothing here is ever edited or removed.',
    head: [{ label: 'When' }, { label: 'Action' }, { label: 'Entity' }, { label: 'Who' }, { label: 'Release' }],
    row: (e) => (
      <tr key={e._id}>
        <td>{date(e.at)}</td><td className="ref">{e.action}</td>
        <td>{e.entity_ref ?? e.entity}</td>
        <td>{e.actor_name ?? e.actor_id}</td><td>{e.release}</td>
      </tr>
    ),
    empty: 'Nothing recorded yet.',
  }),

  M25: Simple({
    title: 'Controlled documents', path: '/documents?limit=50',
    sub: 'A superseded instruction is never on the floor again, and the scan records which version was live at the time.',
    head: [{ label: 'Number' }, { label: 'Title' }, { label: 'Version' }, { label: 'Station' }, { label: 'Trained', num: true }, { label: 'State' }],
    row: (d) => (
      <tr key={d._id}>
        <td className="ref">{d.number}</td><td>{d.title}</td><td>{d.version}</td>
        <td>{d.station ?? '—'}</td>
        <td className="num">{d.training_records?.length ?? 0}</td><td>{state(d.state)}</td>
      </tr>
    ),
    empty: 'No documents.',
  }),
};
