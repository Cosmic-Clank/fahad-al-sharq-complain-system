# TODO

## Playwright smoke tests (idea, from the UI sweep)

The UI sweep (2026-12-17) is done, verified across all four roles and merged into master; see `docs/UI-AUDIT.md`
and "UI standard" in `docs/ARCHITECTURE.md`. Still open from it: smoke tests (log in as each role, open every
sidebar page, fail on console errors or a missing `h1`) so later sweeps are cheap to verify. No automated tests exist yet.

## Other open items
- Measure the live site after the Mumbai region move (`x-vercel-id` should show `bom1`), and
  check notification clicks, complaint-page saves and non-admin roles there (not tested yet).
