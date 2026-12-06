# Current state

Where the project stands right now. **Read this at the start of a session; update
it at the end of any session that changed something** (see "Keeping the docs
current" in `CLAUDE.md`). Keep it short: replace stale lines, don't append a diary.
This repo is public — no credentials, customer data or staff names here.

_Last updated: 2026-12-06_

## Snapshot

- **Branch:** `master` is the live line and is pushed straight to (the user's
  choice); `chore/code-audit` is a working branch kept level with it. Older feature branches (`feature/hr-system`,
  `feature/hr-manager-and-reports`, `feature/oct-19-arabic-evidence-leave`) are
  merged and kept only for history.
- **Database:** production only, migrations applied up to
  `20261206150000_add_notifications`.
- **Health:** `pnpm exec tsc --noEmit -p .` passes. `pnpm lint` fails with 47
  `no-explicit-any` errors in 20 files (mostly `(session.user as any)` in layouts
  and login) plus 4 `no-img-element` warnings. The build ignores lint.
- **Tests:** none. Changes are verified by hand in the browser and with
  throwaway scripts; record what was checked in the commit message.

## Recently shipped (newest first)

- 2026-12-06 — **Notifications** (all roles): bell in the header + Notifications
  page; `notify()` sends to roles/users, one row per recipient. No feature sends any
  yet — low stock is the first planned. Tested as admin with temporary notifications
  (since deleted): targeting, dedupe/resolve, off-site link dropped, click → read +
  open, filters, mark all read (another user's stayed unread).
- 2026-12-06 — **Purchase orders + suppliers** (admin and inventory manager):
  supplier list, POs Draft → Ordered → Partly received / Received (or Closed /
  Cancelled), receiving a delivery adds stock with cost + bill (shows in Restock
  Costs), PO PDF for the supplier. Tested end to end as admin with temporary data
  (since deleted, ids restarted at 1); the inventory-manager pages were only
  checked to refuse an admin, not opened as `INVENTORY_MANAGER`. Arabic toasts not
  viewed in the browser (dictionary entries checked by script).
- 2026-11-29 — Private complaint form: building, photos and video are optional
  (regular form unchanged; commit 638061d). Tested end to end with a temporary private
  complaint (saved with empty building and no files, same-phone resubmission
  refused), then deleted. The "—" display in the admin lists wasn't viewed.

- 2026-11-07 — Private jobs: admin records the amount charged; **Earnings** page +
  Excel export.
- 2026-11-07 — Restocks require cost + bill (private `inventory-bills` bucket);
  **Restock Costs** report.
- 2026-11-04 — Buildings are deactivated/reactivated instead of deleted.
- 2026-11-01 — Private Complaints pages list all complaints again (client's
  choice); role checks read the DB, not the JWT; Dubai dates across pages.
- 2026-10-19/20 — Complaint video evidence, Arabic message dictionary, leave
  requests with signatures, joint letters, salary summary, building field on
  inventory requests.

## Known issues / tech debt

- Lint errors above (`any` casts on the session user — `lib/authz` is the typed
  replacement).
- `ComplaintsTable` hard-codes `createdAt >= 2026-01-01`; older complaints never
  appear in dashboards.
- `reportActions.ts` is one ~143 KB file with embedded assets.
- `README.md` is still the create-next-app template.
- No automated tests.

## Open questions / waiting on the client

- "ppv" on airline tickets was never explained; tickets use generic value/notes.

## Next up

- Inventory request #2: minimum stock level per item → low-stock notifications
  (admin + inventory manager) via `notify()`, Low Stock page, reorder via PO.
- Then: decide which existing events should also notify (new inventory request,
  leave requests, request approved/rejected, …).
