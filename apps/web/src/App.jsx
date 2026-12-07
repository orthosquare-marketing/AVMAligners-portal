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
import { Bell } from './bell.jsx';
import {
  get, post, setTokens, setSignOutHandler, hasSession, refresh,
  setViewingAs, setSeat, getSeat,
} from './api.js';
import { LANGUAGES, storedLanguage, rememberLanguage, formatDate } from './i18n/index.js';
import { setActiveLanguage, t, words, stateWord, areaName, roleName, moduleName } from './i18n/active.js';
import { THEMES, storedTheme, applyTheme, watchSystemTheme } from './theme.js';
import { JOURNEY } from '@avm/core';
import { Users, Permissions } from './screens/access.jsx';
import { Partners, Onboarding } from './screens/partners.jsx';
import { Plans, Approval } from './screens/plans.jsx';
import { Cases } from './screens/cases.jsx';
import { Dentists, Patients } from './screens/people.jsx';
import { PrintOrders, Batches, Machines, FactoryFloor } from './screens/production.jsx';
import { QualityCheck, NonConformance, Documents } from './screens/quality.jsx';
import { Stock, Purchase } from './screens/stock.jsx';
import { Boxes, Consignments } from './screens/dispatch.jsx';
import { PriceLists, Invoices, Statements, AlignerCredit } from './screens/money.jsx';
import { Leads, Territories, Tickets, Offers, LeadSources, DiscountApprovals } from './screens/commercial.jsx';
import { Home } from './screens/home.jsx';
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
  M01: (me, nav) => <Users me={me} {...nav} />,
  M02: (me, nav) => <Permissions me={me} {...nav} />,
  M04: (me, nav) => <Dentists me={me} {...nav} />,
  M27: (me, nav) => <Patients me={me} {...nav} />,
  M05: (me, nav) => <Partners me={me} {...nav} />,
  M08: (me, nav) => <Onboarding me={me} {...nav} />,
  M10: (me, nav) => <Cases me={me} {...nav} />,
  M11: (me, nav) => <Plans me={me} {...nav} />,
  M12: (me, nav) => <Approval me={me} {...nav} />,
  M30: (me, nav) => <FactoryFloor me={me} {...nav} />,
  M13: (me, nav) => <PrintOrders me={me} {...nav} />,
  M14: (me, nav) => <Batches me={me} {...nav} />,
  M15: (me, nav) => <Machines me={me} {...nav} />,
  M16: (me, nav) => <QualityCheck me={me} {...nav} />,
  M17: (me, nav) => <NonConformance me={me} {...nav} />,
  M18: (me, nav) => <Stock me={me} {...nav} />,
  M19: (me, nav) => <Purchase me={me} {...nav} />,
  M20: (me, nav) => <Boxes me={me} {...nav} />,
  M21: (me, nav) => <Consignments me={me} {...nav} />,
  M06: (me, nav) => <PriceLists me={me} {...nav} />,
  M07: (me, nav) => <Leads me={me} {...nav} />,
  M09: (me, nav) => <Territories me={me} {...nav} />,
  M28: (me, nav) => <Offers me={me} {...nav} />,
  M29: (me, nav) => <LeadSources me={me} {...nav} />,
  M31: (me, nav) => <DiscountApprovals me={me} {...nav} />,
  M24: (me, nav) => <Tickets me={me} {...nav} />,
  M22: (me, nav) => <Invoices me={me} {...nav} />,
  M23: (me, nav) => <Statements me={me} {...nav} />,
  M26: (me, nav) => <AlignerCredit me={me} {...nav} />,
  M25: (me, nav) => <Documents me={me} {...nav} />,
};

export default function App() {
  const [me, setMe] = useState(null);
  const [booting, setBooting] = useState(true);
  const [screen, setScreen] = useState(null);
  // What a screen was opened *with*. The drill-down needs it: opening the
  // dentists from a partner's row is the dentists screen plus that partner.
  // Kept beside the screen rather than inside it, so going somewhere else
  // and coming back does not bring an old filter with it.
  const [opened, setOpened] = useState(null);

  /**
   * Where you came from, so there is a way back.
   *
   * Gaurav, 07-12-2026: "When we drill down then going back is a problem."
   * He was right, and it was worse than it sounds. A drill-down replaced the
   * screen outright and kept no history at all — so going from a partner to
   * its dentists, or from a case to its plans, left the person with the
   * sidebar as their only way out, and the sidebar does not know what they
   * had been looking at. Any filter the drill carried was gone too: they
   * landed on the whole list again and had to find their row a second time.
   *
   * A stack rather than a single previous screen, because drills chain —
   * partner, its dentists, that dentist's patients, that patient's cases —
   * and one step back from the fourth should be the third, not the first.
   * Six deep is plenty; past that the oldest falls off, since nobody
   * retraces more than a few steps and an unbounded stack is a slow leak.
   */
  const [trail, setTrail] = useState([]);

  const goTo = useCallback((m, args = null, { remember = true } = {}) => {
    setScreen((was) => {
      if (remember && was && was.key !== m?.key) {
        setTrail((t) => [...t, { screen: was, opened }].slice(-6));
      }
      // Choosing the same screen again from the menu is not a drill: it
      // clears the trail rather than piling the screen onto itself.
      if (!remember) setTrail([]);
      return m;
    });
    setOpened(args);
  }, [opened]);

  const goBack = useCallback(() => {
    setTrail((t) => {
      if (!t.length) return t;
      const last = t[t.length - 1];
      setScreen(last.screen);
      setOpened(last.opened);
      return t.slice(0, -1);
    });
  }, []);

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

  // Viewing the portal as a role (03-12-2026). Starting or ending a view
  // reloads /me, and everything downstream — the menu, the screens, the
  // controls — follows from that one object, which is why none of them have
  // to know this feature exists.
  //
  // The screen is reset on the way in and on the way out: the module he was
  // on may be one the viewed role has never heard of.
  const viewAsRole = useCallback(async (role) => {
    if (role) await post('/view-as', { role });
    setViewingAs(role);
    setScreen(null);
    try {
      setMe(await get('/me'));
    } catch {
      // Leaving a view must not be able to strand him inside one.
      setViewingAs(null);
      setMe(await get('/me'));
    }
  }, []);

  /**
   * Moving to the other seat (06-12-2026).
   *
   * The screen is reset, because the module she was on may be one the other
   * seat has never heard of — a dentist's plan screen does not exist on the
   * partner side, and leaving her there would show an empty page.
   *
   * If the portal refuses the seat, the switch is put back rather than left
   * pointing at a seat she is not in. A screen that disagrees with the server
   * about who is acting is worse than a failed switch.
   */
  const takeSeat = useCallback(async (role) => {
    const before = getSeat();
    setSeat(role);
    setScreen(null);
    try {
      setMe(await get('/me'));
    } catch {
      setSeat(before);
      setMe(await get('/me'));
    }
  }, []);

  if (booting) return null;
  if (!me) return <SignIn onSignedIn={setMe} settings={settings} />;

  return (
    <Shell
      // The seat is part of the key: switching seats rebuilds the shell, so
      // no screen keeps state belonging to the other side of the same person.
      key={`${language}:${me.viewing_as?.role ?? 'self'}:${me.seats?.acting_as ?? ''}`}
      me={me}
      screen={screen}
      opened={opened}
      onScreen={goTo}
      back={trail.length ? trail[trail.length - 1] : null}
      onBack={goBack}
      onSignOut={signOut}
      onViewAs={viewAsRole}
      onSeat={takeSeat}
      settings={settings}
    />
  );
}

// ---------------------------------------------------------------------------

/**
 * Language and appearance.
 *
 * Two shapes of the same two choices: `compact` is the pair under a rule on
 * the sign-in card, and the plain one is the pair inside the account menu.
 * There is only one of each on the page at a time, but the ids still carry a
 * prefix, because two labels pointing at one control is a bug that shows up
 * only for somebody using a screen reader.
 */
function Settings({ settings, compact, idPrefix = 'set' }) {
  const { language, chooseLanguage, theme, chooseTheme } = settings;
  const lang = `${idPrefix}-language`;
  const mode = `${idPrefix}-theme`;

  return (
    <div className={`settings${compact ? ' compact' : ''}`}>
      <label htmlFor={lang}>{t('ui.language')}</label>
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

/**
 * The letters on the account button. Two words give two letters, one word
 * gives one: a name in any of these ten scripts is still recognisable by the
 * shape it starts with, and anything cleverer than this gets a Tamil or
 * Devanagari name wrong.
 */
function initialsOf(name = '') {
  const parts = String(name).trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '·';
  if (parts.length === 1) return [...parts[0]][0];
  return [...parts[0]][0] + [...parts[parts.length - 1]][0];
}

/**
 * Who is signed in, top right, where every portal keeps it.
 *
 * It holds the three things that belong to the person rather than to the
 * work: their name and role, how the portal talks to them, and the way out.
 * Shut, it is a name and a role; open, it is the same panel on a phone as on
 * a desk, so there is one place to look either way.
 */
function Account({ me, settings, onSignOut, onViewAs, onSeat }) {
  const [open, setOpen] = useState(false);
  const box = React.useRef(null);

  // A menu that stays open after you have looked away is a menu in the way.
  useEffect(() => {
    if (!open) return undefined;
    const away = (e) => { if (box.current && !box.current.contains(e.target)) setOpen(false); };
    const key = (e) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', away);
    document.addEventListener('keydown', key);
    return () => {
      document.removeEventListener('mousedown', away);
      document.removeEventListener('keydown', key);
    };
  }, [open]);

  const initials = initialsOf(me.me.name);

  return (
    <div className={`account${open ? ' open' : ''}`} ref={box}>
      <button
        type="button"
        className="plain accountbutton"
        aria-haspopup="true"
        aria-expanded={open}
        aria-label={t('ui.accountMenu')}
        onClick={() => setOpen((x) => !x)}
      >
        <span className="avatar" aria-hidden="true">{initials}</span>
        <span className="accountwords">
          <b>{me.me.name}</b>
          <small>{roleName(me.me.role)}</small>
        </span>
        <span className="chev" aria-hidden="true" />
      </button>

      {open && (
        <div className="accountmenu">
          <div className="accountwho">
            <span className="avatar big" aria-hidden="true">{initials}</span>
            <span>
              <b>{me.me.name}</b>
              <small>{roleName(me.me.role)}</small>
            </span>
          </div>

          <Settings settings={settings} idPrefix="acct" />

          {/* Two seats on one login (06-12-2026): a treating dentist who also
              buys from us. Offered only where the portal says this login
              holds both, and the portal refuses a seat it did not offer, so
              the menu and the rule agree even if somebody reaches this
              component another way.

              Not shown inside a role view: that is read-only, and a switch
              that cannot change anything is a control that lies. */}
          {me.seats && !me.viewing_as && onSeat && (
            <SeatPicker
              seats={me.seats}
              onSeat={(role) => { setOpen(false); onSeat(role); }}
            />
          )}

          {/* Only the Super Admin is offered this, and the endpoint behind
              it refuses anybody else, so the menu and the rule agree even if
              somebody reaches the component another way. */}
          {me.me.role === 'super_admin' && !me.viewing_as && onViewAs && (
            <ViewAsPicker onViewAs={(role) => { setOpen(false); onViewAs(role); }} />
          )}

          <button
            className="plain wide"
            type="button"
            onClick={() => { setOpen(false); onSignOut(); }}
          >
            {t('ui.signOut')}
          </button>

          <div className="release">{me.release}</div>
        </div>
      )}
    </div>
  );
}

/**
 * Which seat a two-seat login is sitting in.
 *
 * Deliberately not a dropdown of roles like the view-as picker: there are two
 * of them and they are the two sides of one person, so both are on screen and
 * the one she is in is marked. A switch you can see the far side of is easier
 * to trust than a list you have to open.
 *
 * The seat she is already in is not a control. Pressing it would reload the
 * portal to show her exactly what she is looking at.
 */
function SeatPicker({ seats, onSeat }) {
  return (
    <div className="seats">
      <div className="seatlabel">{t('ui.yourSeats')}</div>
      {seats.holds.map((role) => {
        const here = role === seats.acting_as;
        return (
          <button
            key={role}
            type="button"
            className={`plain wide${here ? ' here' : ''}`}
            disabled={here}
            onClick={() => onSeat(role)}
          >
            {roleName(role)}
            {here && <span className="hint"> · {t('ui.youAreHere')}</span>}
          </button>
        );
      })}
      <div className="hint">{t('ui.oneSeatAtATime')}</div>
    </div>
  );
}

/**
 * The banner over a role view.
 *
 * It is loud on purpose. A screenshot of this taken out of context must not
 * read as that role's own screen, and he must never be a click away from
 * wondering why nothing he presses works. So it says which role, that it is
 * read-only, whose eyes are really behind it, and — for a role whose records
 * belong to one person — why the lists are empty.
 */
function ViewingBanner({ viewing, onLeave }) {
  return (
    <div className="viewbanner" role="status">
      <div className="viewbanner-say">
        <strong>{t('ui.viewingAs')} {roleName(viewing.role)}</strong>
        <span>{t('ui.viewingReadOnly')}</span>
        {/* Whose records these are. Named where there is a name, because a
            screenshot of somebody's own patients must say whose they are —
            and where the role is personal and nobody holds it, the old
            explanation is still the true one. */}
        {viewing.personal && (viewing.standing_in
          ? <span>{t('ui.viewingBook')} {viewing.standing_in.name}</span>
          : <span>{t('ui.viewingNobody')}</span>)}
      </div>
      <button type="button" onClick={() => onLeave(null)}>{t('ui.leaveView')}</button>
    </div>
  );
}

/**
 * The picker, in the account menu, for the Super Admin alone.
 *
 * A role and never a person: nothing in the audit trail can ever carry
 * somebody else's name against an act they did not commit. What the view
 * borrows, for a role whose records belong to one person, is that person's
 * scope for reading — the banner names them — so the screens show a real
 * book instead of an empty one.
 */
function ViewAsPicker({ onViewAs }) {
  const [roles, setRoles] = useState(null);

  useEffect(() => {
    let alive = true;
    get('/view-as')
      .then((r) => { if (alive) setRoles(r.roles); })
      .catch(() => { if (alive) setRoles([]); });
    return () => { alive = false; };
  }, []);

  if (!roles?.length) return null;

  return (
    <label className="viewas">
      <span>{t('ui.viewAsRole')}</span>
      <select
        value=""
        onChange={(e) => { if (e.target.value) onViewAs(e.target.value); }}
      >
        <option value="">{t('ui.pickRole')}</option>
        {roles.map((r) => (
          <option key={r.key} value={r.key}>
            {/* A role nobody holds opens onto empty screens, so the picker
                says so before he picks it rather than after. */}
            {roleName(r.key)}{r.personal && r.held === false ? ` — ${t('ui.shapeOnly')}` : ''}
          </option>
        ))}
      </select>
    </label>
  );
}

function Shell({ me, screen, opened, onScreen, back, onBack, onSignOut, onViewAs, onSeat, settings }) {
  // On a phone the menu is a drawer. Twenty-five modules in a column is a
  // fine way to find things on a desk and a wall of text on a handset, where
  // the screen has to belong to the work and not to the list of work.
  const [menuOpen, setMenuOpen] = useState(false);

  // Twenty-five screens is more than anybody scans. The filter reads the
  // module's name and its area in the language in force, so "quality" and
  // "क्वालिटी" both find the same row.
  const [query, setQuery] = useState('');

  // The menu is grouped by area, and the groups read in the order the work
  // actually flows — an enquiry, a partner, their dentists and patients,
  // the case, the plan, the approval, the factory, dispatch, the money.
  // Not the order of AREAS, which is the order of the letters in an access
  // grid row and exists for a different reason entirely.
  const groups = useMemo(() => {
    const look = query.trim().toLowerCase();
    const out = [];
    for (const m of me.menu) {
      if (look
        && !moduleName(m).toLowerCase().includes(look)
        && !areaName(m.area).toLowerCase().includes(look)) continue;
      let g = out.find((x) => x.area === m.area);
      if (!g) { g = { area: m.area, items: [] }; out.push(g); }
      g.items.push(m);
    }
    // An area the journey has not heard of still appears, at the end,
    // rather than vanishing from the menu of whoever can reach it.
    return out.sort((a, b) => {
      const ai = JOURNEY.indexOf(a.area); const bi = JOURNEY.indexOf(b.area);
      return (ai < 0 ? 99 : ai) - (bi < 0 ? 99 : bi);
    });
  }, [me.menu, query]);

  // No screen chosen means home, as of 03-12-2026. It used to mean "the
  // first built module in your menu", which dropped everybody straight into
  // a table of records with no idea what was waiting on them.
  const current = screen;

  // Picking something is the end of using the menu, so it closes itself.
  const go = (m) => { onScreen(m, null, { remember: false }); setMenuOpen(false); };

  /**
   * The way from one table into another: the dentists of this partner, the
   * patients of this dentist, the cases of this patient.
   *
   * It carries a reference and never a database id — the chip says it in
   * words and the person may read it aloud — and it goes through the menu
   * the viewer actually has, so a drill-down can never open a screen that
   * role was not given.
   */
  const drill = useCallback((key, args) => {
    const target = me.menu.find((m) => m.key === key);
    if (!target) return;
    onScreen(target, args);
    setMenuOpen(false);
  }, [me.menu, onScreen]);

  return (
    <div className={`shell${menuOpen ? ' menu-open' : ''}${me.viewing_as ? ' viewing' : ''}`}>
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

        {/* The mark the partners and the clinics already know, whole, in the
            corner every portal keeps its name in. */}
        <img className="wordmark" src="/logo.png" alt="AVMAligners — Invisible &amp; Sleek" />

        {/* Where you are. The drawer stops showing it the moment it closes,
            and on a desk the sidebar is a list of everything rather than a
            statement about this screen. */}
        {/* The way back from a drill-down, beside where you are.
            Added 07-12-2026: a drill replaced the screen and kept no
            history, so the only way out of "this partner's dentists" was the
            sidebar, which does not know what you had been looking at — and
            it dropped the filter you drilled with, landing you on the whole
            list to find your row again. It names the screen it goes to, so
            it is a decision rather than a guess. */}
        {back && (
          <button className="plain back" type="button" onClick={onBack}>
            <span aria-hidden="true">←</span>
            <span className="backTo">{moduleName(back.screen)}</span>
          </button>
        )}

        {current && (
          <div className="where">
            <span className="area">{areaName(current.area)}</span>
            <span className="now">{moduleName(current)}</span>
          </div>
        )}

        {/* The bell, beside the account menu. Every login has one, whatever
            modules they hold: a channel partner with four screens still needs
            to be told their dentist has sealed a plan. */}
        <Bell onGo={(n) => n.module && drill(n.module, n.ref ? { ref: n.ref } : {})} />

        <Account
          me={me}
          settings={settings}
          onSignOut={onSignOut}
          onViewAs={onViewAs}
          onSeat={onSeat}
        />
      </header>

      {me.viewing_as && <ViewingBanner viewing={me.viewing_as} onLeave={onViewAs} />}

      {/* Tapping away from an open drawer closes it, which is what every
          phone does and what a thumb reaches for first. */}
      <div
        className="scrim"
        hidden={!menuOpen}
        onClick={() => setMenuOpen(false)}
        aria-hidden="true"
      />

      <aside className="side">
        <div className="find">
          <input
            type="search"
            value={query}
            placeholder={t('ui.findScreen')}
            aria-label={t('ui.findScreen')}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>

        <nav aria-label={t('ui.openMenu')}>
          {/* Home sits above the areas and outside the search, because it is
              not one of the twenty-five screens — it is where you start. */}
          <div className="navgroup">
            <div className="group">{t('ui.myDesk')}</div>
            <button
              type="button"
              className={`item${current ? '' : ' on'}`}
              aria-current={current ? undefined : 'page'}
              onClick={() => go(null)}
            >
              <span className="itemname">{t('ui.home')}</span>
            </button>
          </div>

          {groups.map((g) => (
            <div className="navgroup" key={g.area}>
              <div className="group">{areaName(g.area)}</div>
              {g.items.map((m) => (
                <button
                  key={m.key}
                  type="button"
                  className={`item${m.key === current?.key ? ' on' : ''}${m.built ? '' : ' gap'}`}
                  aria-current={m.key === current?.key ? 'page' : undefined}
                  onClick={() => go(m)}
                >
                  <span className="itemname">{moduleName(m)}</span>
                  {!m.built && <span className="phase">{t('ui.phase')} {m.phase}</span>}
                </button>
              ))}
            </div>
          ))}

          {groups.length === 0 && <div className="nomatch">{t('ui.nothingMatches')}</div>}
        </nav>
      </aside>

      <main>
        <div className="page">
          {!current ? <Home me={me} onScreen={onScreen} drill={drill} />
            : !current.built ? <Gap module={current} />
              : BUILT[current.key] ? BUILT[current.key](me, { opened, drill })
                : SCREENS[current.key]
                  ? React.createElement(SCREENS[current.key],
                    { me, module: current, opened, drill })
                  : <NoScreen module={current} />}
        </div>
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
