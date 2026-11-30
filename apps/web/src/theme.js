// Light or dark, or whatever the device says.
//
// Three states, not two. "System" is the default and the honest one: a
// handset that goes dark at sunset should take the portal with it. The other
// two are a deliberate override and are remembered.
//
// The choice is written to the root element as data-theme, which is what the
// stylesheet keys off. Nothing else in the app needs to know.

const KEY = 'avmaligners.theme';

export const THEMES = ['system', 'light', 'dark'];

/** What was chosen last time, or "system". Storage can be unavailable — a
 *  private window, blocked site data — and that is not a reason to fail. */
export function storedTheme() {
  try {
    const v = localStorage.getItem(KEY);
    return THEMES.includes(v) ? v : 'system';
  } catch {
    return 'system';
  }
}

export function applyTheme(theme) {
  const root = document.documentElement;
  if (theme === 'system') root.removeAttribute('data-theme');
  else root.setAttribute('data-theme', theme);

  // The browser's own furniture — the address bar on a phone — follows this.
  const dark = theme === 'dark'
    || (theme === 'system' && window.matchMedia?.('(prefers-color-scheme: dark)').matches);
  document.querySelector('meta[name="theme-color"]')
    ?.setAttribute('content', dark ? '#131425' : '#362997');

  try { localStorage.setItem(KEY, theme); } catch { /* fine without it */ }
}

/** Follow the device while the choice is "system", so a phone that switches
 *  at sunset switches the portal with it, without a reload. */
export function watchSystemTheme(current) {
  const mq = window.matchMedia?.('(prefers-color-scheme: dark)');
  if (!mq) return () => {};
  const onChange = () => { if (current() === 'system') applyTheme('system'); };
  mq.addEventListener('change', onChange);
  return () => mq.removeEventListener('change', onChange);
}
