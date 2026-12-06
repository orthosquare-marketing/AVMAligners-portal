// One rule, for one defect.
//
// On 06-12-2026 a sweeping edit added a `browse` prop to every table in three
// screen files, including three components that never declare `browse`. The
// Vite build passed — a bundler resolves imports, not identifiers — and the
// three screens would have thrown a ReferenceError the moment somebody
// opened them. A static scan found them; this makes the scan permanent.
//
// So this config is deliberately almost empty. It is not a style guide and
// is not here to have opinions about the code: every rule off, `no-undef`
// on. A name used and never declared is not a matter of taste, it is a
// screen that crashes, and it is the one thing the four pre-merge checks
// could not see.
//
// Run with `npm run lint`, which is part of those checks.

import globals from 'globals';

export default [
  {
    files: ['apps/web/src/**/*.{js,jsx}'],
    languageOptions: {
      ecmaVersion: 2023,
      sourceType: 'module',
      globals: { ...globals.browser },
      parserOptions: {
        // The screens are JSX. Without this the parser stops at the first tag.
        ecmaFeatures: { jsx: true },
      },
    },
    // Off: the repo carries a few `eslint-disable` comments written for a
    // fuller linter that is not what this config is. Reporting them as
    // unused would bury the one error that matters in warnings.
    linterOptions: { reportUnusedDisableDirectives: false },
    rules: { 'no-undef': 'error' },
  },
  {
    files: ['packages/*/src/**/*.js', 'scripts/**/*.mjs', 'packages/*/test/**/*.js'],
    languageOptions: {
      ecmaVersion: 2023,
      sourceType: 'module',
      globals: { ...globals.node },
    },
    // Off: the repo carries a few `eslint-disable` comments written for a
    // fuller linter that is not what this config is. Reporting them as
    // unused would bury the one error that matters in warnings.
    linterOptions: { reportUnusedDisableDirectives: false },
    rules: { 'no-undef': 'error' },
  },
];
