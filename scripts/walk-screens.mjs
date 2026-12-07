// Open every screen in every role's own menu and report anything thrown.
//
// Written 06-12-2026, after a sweeping edit left three components using a
// `browse` they never declared and four more using a `me` that was never
// passed in. Every one built cleanly — a bundler resolves imports, not
// identifiers — and every one would have thrown a ReferenceError the moment
// somebody opened the screen. `npm run lint` now catches that particular
// shape; this catches the rest of the family: a null read, a hook called
// conditionally, a map over something that is not an array.
//
// Two runs, because one takes a few minutes:
//
//   npm run walk                 the desk, light
//   WALK=phone npm run walk      a phone, dark
//
// Needs the dev portal up: PORT=4100 node scripts/dev-no-db.mjs
//
// Not part of `npm test`: it needs a browser and a running portal. It is the
// third of the pre-merge checks in CLAUDE.md, done properly.
import pw from '/opt/npm-tools/node_modules/playwright/index.js';

const BASE = process.env.PORTAL ?? 'http://localhost:4100';
const PASS = process.env.WALK_PASSWORD ?? 'CorrectHorse99';

const api = async (p, opt) => {
  const r = await fetch(`${BASE}/api${p}`, opt);
  return r.json();
};

const token = (await api('/session/sign-in', {
  method: 'POST', headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ email: 'super@avmsmiles.com', password: PASS }),
})).access_token;

const users = (await api('/users?limit=200', { headers: { authorization: `Bearer ${token}` } })).rows ?? [];
// Every login the dev portal has, including the two from outside.
//
// This read `@avmsmiles.com` until 06-12-2026, which is the staff domain —
// so the channel partner and the treating dentist were the only two logins
// the screens check never opened. They are also the two whose screens are
// most of the portal's point, and on that day eight faults were found by
// hand in the partner's seat alone, four of them on screens this walk had
// been reporting as fine for a week. A check that cannot cover the role in
// question reports success it has not earned.
//
// A closed login still cannot sign in, so it stays out.
const logins = users.filter((u) => u.email && u.state !== 'closed');


/**
 * Is the text on this control readable against what is behind it?
 *
 * Added 06-12-2026, after Gaurav reported that text went unreadable under
 * the pointer and the measurement showed a sort heading hovered in light
 * mode was `rgb(54,41,151)` on `rgb(42,31,120)` — indigo on indigo, a
 * contrast ratio of 1.1. It was the second bug of exactly that shape: a
 * blanket `button:hover` rule that sets a background and assumes the text
 * on top of it is the solid button's white.
 *
 * So it is measured rather than looked at. WCAG's own arithmetic, and its
 * own threshold of 4.5 for ordinary text — the point is not the standard,
 * it is that "looks fine to me" is not a check and this is.
 */
const CONTRAST_JS = `(sel) => {
  const el = document.querySelector(sel);
  if (!el) return null;

  const lum = (c) => {
    const [r, g, b] = c.map((v) => {
      const x = v / 255;
      return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const parse = (s) => (s.match(/[\\d.]+/g) ?? []).map(Number);

  // What is actually behind it: the first ancestor that paints something.
  const behind = (node) => {
    for (let n = node; n; n = n.parentElement) {
      const c = parse(getComputedStyle(n).backgroundColor);
      if (c.length >= 3 && (c[3] === undefined || c[3] > 0.95)) return c;
    }
    return [255, 255, 255];
  };

  const fg = parse(getComputedStyle(el).color);
  const own = parse(getComputedStyle(el).backgroundColor);
  const bg = (own.length >= 3 && (own[3] === undefined || own[3] > 0.95)) ? own : behind(el);

  const a = lum(fg.slice(0, 3));
  const b = lum(bg.slice(0, 3));
  const ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
  return { ratio: Math.round(ratio * 100) / 100, fg: fg.slice(0, 3), bg: bg.slice(0, 3) };
}`;

/** The controls worth measuring, one representative of each on a screen. */
const CONTROLS = [
  'button.plain', 'button.sort', 'button.link', 'th.sortable button',
  '.item', '.bellbutton', '.accountbutton', 'button:not(.plain):not(.item)',
];

const MIN_CONTRAST = 4.5;

const browser = await pw.chromium.launch();
const problems = [];
let opened = 0;
// How many menu items the walk was offered across every login and seat. The
// floor at the bottom is read against this rather than a flat number per
// login, because the seats were trimmed to their own work on 07-12-2026 and
// two of them are honestly short.
let offered = 0;

const PLAN = (process.env.WALK === 'phone')
  ? [['dark', 390, 844]]
  : [['light', 1440, 900]];

for (const [scheme, w, h] of PLAN) {
  {
    const ctx = await browser.newContext({ viewport: { width: w, height: h }, colorScheme: scheme });
    for (const u of logins) {
      const page = await ctx.newPage();
      const seen = [];
      page.on('pageerror', (e) => seen.push(`PAGE ${e.message}`));
      page.on('console', (m) => {
        if (m.type() !== 'error') return;
        const text = m.text();
        // A refused request is not a fault. The portal answers 403 where a
        // role may not act, 404 where a record is not theirs — never 403,
        // by the rule in CLAUDE.md — and 503 where a module is held back
        // from this phase. The browser logs each of those to the console,
        // and opening a record as a role who cannot read it produces them
        // by design. Reporting them would bury a real one.
        //
        // 500 is not on that list and never will be, so it is kept.
        if (/Failed to load resource/.test(text) && /\b(40[0-9]|41[0-9]|429|503)\b/.test(text)) return;
        seen.push(`CONSOLE ${text}`);
      });
      // The one 404 that is always a fault: a screen asking for a path the
      // portal does not serve. A refused record and a wrong URL both answer
      // 404 and both read the same in the console, which is how the factory
      // floor shipped asking for '/api/api/factory-floor' — drawing itself
      // empty, throwing nothing, and passing this walk. The bodies differ,
      // and the body is the only place they do.
      page.on('response', async (res) => {
        if (res.status() !== 404) return;
        try {
          const body = await res.text();
          if (/No such endpoint/.test(body)) {
            seen.push(`NO SUCH ENDPOINT ${new URL(res.url()).pathname}`);
          }
        } catch { /* a navigation can discard the body; nothing to judge then */ }
      });
      try {
        await page.goto(`${BASE}/`, { waitUntil: 'networkidle' });
        await page.fill('#email', u.email);
        await page.fill('#password', PASS);
        await page.click('button[type=submit]');
        // networkidle resolves before React has drawn the shell, so waiting
        // on it alone finds an empty menu and the walk passes vacuously.
        await page.locator('.side nav button.item').first().waitFor({ timeout: 10000 });

        // On a phone the sidebar is behind a toggle. Open it, or every
        // click below misses and the walk passes having opened nothing —
        // which is how a check lies.
        const toggle = page.locator('button.burger').first();
        if (await toggle.isVisible().catch(() => false)) await toggle.click();

        // Every seat this login holds, not only the one it lands in.
        //
        // Added 06-12-2026 with the two-seat login. A treating dentist who
        // also buys from us signs in on her partner side; her chair's screens
        // are one switch away and this walk would never have opened them —
        // the same vacuum as the logins it used to skip and the rows it used
        // to leave unclicked. A seat nobody opens is a seat nobody checked.
        const seatSwitch = async () => {
          const acct = page.locator('button.accountbutton').first();
          if (!(await acct.count())) return 0;
          await acct.click({ timeout: 3000 }).catch(() => {});
          await page.waitForTimeout(250);
          const other = page.locator('.seats button:not([disabled])');
          const count = await other.count();
          if (!count) {
            // Shut the menu again, or it covers the next click.
            await page.keyboard.press('Escape').catch(() => {});
            return 0;
          }
          return count;
        };

        const seats = (await seatSwitch()) > 0 ? ['first', 'second'] : ['first'];
        await page.keyboard.press('Escape').catch(() => {});

        for (const seat of seats) {
          if (seat === 'second') {
            // The role under her name, before the switch. Waiting for this
            // to change is the only honest signal that the new seat's menu
            // is on screen.
            //
            // Waiting for the first menu item instead passed at once against
            // the *old* menu, which still had fourteen items while the new
            // one has six — so the walk then asked for the seventh, waited
            // thirty seconds for a button that no longer existed, and
            // reported it as a sign-in fault on a role called "partner". The
            // shell is rebuilt on a switch and a rebuild is not instant.
            const was = await page.locator('.accountwords small').innerText()
              .catch(() => '');
            await seatSwitch();
            await page.locator('.seats button:not([disabled])').first()
              .click({ timeout: 3000 }).catch(() => {});
            // As a string, like CONTRAST_JS above: this runs in the page, not
            // here, and `document` does not exist in this file — which is
            // exactly what `no-undef` is for.
            await page.waitForFunction(
              `(() => {
                const el = document.querySelector('.accountwords small');
                const now = el && el.textContent.trim();
                return !!now && now !== ${JSON.stringify(was)};
              })()`,
              null,
              { timeout: 10000 },
            ).catch(() => {
              problems.push(`${scheme} ${w}px  ${u.role}  seat switch did not take`);
            });
            await page.locator('.side nav button.item').first()
              .waitFor({ timeout: 10000 }).catch(() => {});
            if (await toggle.isVisible().catch(() => false)) await toggle.click();
          }

          const items = page.locator('.side nav button.item');
          const n = await items.count();
          if (n === 0) problems.push(`${scheme} ${w}px  ${u.role} (${seat} seat)  menu  no items found at all`);
          offered += n;

          for (let i = 0; i < n; i += 1) {
            const label = (await items.nth(i).textContent())?.trim() ?? `#${i}`;
            const before = seen.length;
            if (await toggle.isVisible().catch(() => false)) await toggle.click();
            await items.nth(i).click({ timeout: 4000 }).catch(() => {});
            await page.waitForTimeout(120);
            opened += 1;

            // Hover each kind of control and measure what the text sits on.
            for (const sel of CONTROLS) {
              const el = page.locator(sel).first();
              if (!(await el.count())) continue;
              await el.hover({ timeout: 1500 }).catch(() => {});
              const m = await page.evaluate(
                ([js, s2]) => eval(js)(s2), [CONTRAST_JS, sel],
              ).catch(() => null);
              if (m && m.ratio < MIN_CONTRAST) {
                problems.push(
                  `${scheme} ${w}px  ${u.role} (${seat} seat)  "${label}"  CONTRAST ${sel} `
                  + `${m.ratio}:1  rgb(${m.fg}) on rgb(${m.bg})`,
                );
              }
            }
            for (const e of seen.slice(before)) {
              problems.push(`${scheme} ${w}px  ${u.role} (${seat} seat)  "${label}"  ${e}`);
            }

            // And open the first record on the screen, if it has one.
            //
            // Added 06-12-2026, after a channel partner opening any case on
            // the live portal got a blank screen. A `useEffect` had been put
            // above the `const` it reads, which throws the moment the panel
            // renders — and nothing saw it. The tests do not render, a
            // bundler resolves imports and not order, `no-undef` sees a name
            // that is declared, and this walk opened every screen in every
            // menu and never once clicked a row.
            //
            // A list and the panel behind it are different code. Opening the
            // list and calling the screen checked is the same vacuum as the
            // logins this walk used to skip: it reports a success it has not
            // earned.
            // The control in the last cell, which is the one that opens the
            // record. The first button in a row is usually a parent link —
            // the patient, the partner — and clicking that drills to another
            // screen instead, which looks like a pass and opens nothing.
            const row = page.locator('table tbody tr td:last-child button').first();
            if (await row.count()) {
              const was = seen.length;
              await row.click({ timeout: 4000 }).catch(() => {});
              // Panels fetch before they draw, so the throw lands after the
              // click rather than during it.
              await page.waitForTimeout(600);
              opened += 1;
              for (const e of seen.slice(was)) {
                problems.push(`${scheme} ${w}px  ${u.role} (${seat} seat)  "${label}" record  ${e}`);
              }
              // Back to the list, so the next menu item starts from a known
              // place rather than inside whatever this opened.
              const close = page.locator('button.plain', { hasText: /close/i }).first();
              if (await close.count()) await close.click({ timeout: 2000 }).catch(() => {});
            }
          }
        }

      } catch (e) {
        problems.push(`${scheme} ${w}px  ${u.role}  sign-in  ${e.message}`);
      }
      console.log(`  ${scheme} ${w}px  ${u.role}: ${opened} opens so far`);
      await page.close();
    }
    await ctx.close();
  }
}

await browser.close();
console.log(`${logins.length} logins, ${opened} screen opens`);
// A React key warning is noise; a thrown error is not. Both are printed,
// errors first, because one of them is the reason this script exists.
const dim = [...new Set(problems.filter((p) => p.includes('CONTRAST ')))];
console.log(dim.length
  ? `\n${dim.length} unreadable on hover:\n${dim.slice(0, 20).join('\n')}`
  : '\nevery control readable under the pointer');
if (dim.length) process.exitCode = 1;

const hard = problems.filter((p) => p.includes('PAGE '));
console.log(hard.length ? `\n${hard.length} THROWN:\n${hard.join('\n')}` : '\nnothing thrown');

// Anything that is neither a contrast measurement nor a thrown error: a
// sign-in that timed out, a locator that never appeared, a seat switch that
// did not take. These were printed and then ignored until 06-12-2026, when a
// thirty-second timeout on a menu that had changed under the walk was
// reported beside "nothing thrown" and exit code 0. A check that reports a
// failure as a success is worse than no check.
const broke = problems.filter((p) => !p.includes('CONTRAST ') && !p.includes('PAGE '));
if (broke.length) {
  console.log(`\n${broke.length} DID NOT RUN PROPERLY:\n${broke.join('\n')}`);
  process.exitCode = 1;
}

// A walk that opened nothing is not a pass. The first version of this script
// reported "nothing thrown" having clicked eight menu items in eighty
// sessions, because it waited on networkidle and React had not drawn the
// menu yet. Silence has to be earned.
//
// Counted against the menus themselves as of 07-12-2026, not against a flat
// five per login. Seats were trimmed to their own work that day and
// logistics came out at two screens, which is right — they hand parcels to a
// courier — and a floor of five would have failed the walk for being
// correct. What the floor is really for is a walk that clicked nothing, so
// it asks the only question that stays true as menus change: did it open
// most of what it was offered?
if (opened < Math.floor(offered * 0.8)) {
  console.log(`\nTOO FEW OPENS (${opened} of ${offered} offered) — the walk did not actually walk.`);
  process.exitCode = 1;
}
if (hard.length) process.exitCode = 1;
const soft = problems.filter((p) => !p.includes('PAGE ') && !p.includes('CONTRAST '));
if (soft.length) console.log(`\n${soft.length} console errors:\n${[...new Set(soft)].slice(0, 25).join('\n')}`);
