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
const logins = users.filter((u) => u.email?.endsWith('@avmsmiles.com') && u.state !== 'closed');

const browser = await pw.chromium.launch();
const problems = [];
let opened = 0;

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
      page.on('console', (m) => { if (m.type() === 'error') seen.push(`CONSOLE ${m.text()}`); });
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

        const items = page.locator('.side nav button.item');
        const n = await items.count();
        if (n === 0) problems.push(`${scheme} ${w}px  ${u.role}  menu  no items found at all`);

        for (let i = 0; i < n; i += 1) {
          const label = (await items.nth(i).textContent())?.trim() ?? `#${i}`;
          const before = seen.length;
          if (await toggle.isVisible().catch(() => false)) await toggle.click();
          await items.nth(i).click({ timeout: 4000 }).catch(() => {});
          await page.waitForTimeout(120);
          opened += 1;
          for (const e of seen.slice(before)) {
            problems.push(`${scheme} ${w}px  ${u.role}  "${label}"  ${e}`);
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
const hard = problems.filter((p) => p.includes('PAGE '));
console.log(hard.length ? `\n${hard.length} THROWN:\n${hard.join('\n')}` : '\nnothing thrown');

// A walk that opened nothing is not a pass. The first version of this script
// reported "nothing thrown" having clicked eight menu items in eighty
// sessions, because it waited on networkidle and React had not drawn the
// menu yet. Silence has to be earned.
if (opened < logins.length * 5) {
  console.log(`\nTOO FEW OPENS (${opened}) — the walk did not actually walk.`);
  process.exitCode = 1;
}
if (hard.length) process.exitCode = 1;
const soft = problems.filter((p) => !p.includes('PAGE '));
if (soft.length) console.log(`\n${soft.length} console errors:\n${[...new Set(soft)].slice(0, 25).join('\n')}`);
