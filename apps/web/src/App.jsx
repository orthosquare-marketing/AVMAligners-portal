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
import { Users, Permissions } from './screens/access.jsx';
import { Partners, Onboarding } from './screens/partners.jsx';
import { Plans, Approval } from './screens/plans.jsx';
import { Cases, People } from './screens/cases.jsx';
import { PrintOrders, Batches, Machines } from './screens/production.jsx';
import { QualityCheck, NonConformance, Documents } from './screens/quality.jsx';
import { Stock, Purchase } from './screens/stock.jsx';
import { Boxes, Consignments } from './screens/dispatch.jsx';
import { PriceLists, Invoices, Statements } from './screens/money.jsx';
import { Leads, Territories, Tickets } from './screens/commercial.jsx';
import { MASK, col, state, useRows, Table } from './common.jsx';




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

// Which modules have a screen of their own. A map rather than a chain of
// ternaries: the chain grew one arm per module and had got long enough to
// hide a duplicate branch, which is a bug that cannot be seen by reading.
const BUILT = {
  M01: (me) => <Users me={me} />,
  M02: (me) => <Permissions me={me} />,
  M04: (me) => <People me={me} />,
  M05: (me) => <Partners me={me} />,
  M08: (me) => <Onboarding me={me} />,
  M10: (me) => <Cases me={me} />,
  M11: (me) => <Plans me={me} />,
  M12: (me) => <Approval me={me} />,
  M13: (me) => <PrintOrders me={me} />,
  M14: (me) => <Batches me={me} />,
  M15: (me) => <Machines me={me} />,
  M16: (me) => <QualityCheck me={me} />,
  M17: (me) => <NonConformance me={me} />,
  M18: (me) => <Stock me={me} />,
  M19: (me) => <Purchase me={me} />,
  M20: (me) => <Boxes me={me} />,
  M21: (me) => <Consignments me={me} />,
  M06: (me) => <PriceLists me={me} />,
  M07: (me) => <Leads me={me} />,
  M09: (me) => <Territories me={me} />,
  M24: (me) => <Tickets me={me} />,
  M22: (me) => <Invoices me={me} />,
  M23: (me) => <Statements me={me} />,
  M25: (me) => <Documents me={me} />,
};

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
            : BUILT[current.key] ? BUILT[current.key](me)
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

const money = (v) => (v === MASK ? <span className="masked">{MASK}</span> : rupees(v));

const SCREENS = {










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

};
