# Current state

Where the project stands right now. **Read this at the start of a session; update
it at the end of any session that changed something** (see "Keeping the docs
current" in `CLAUDE.md`). Keep it short: replace stale lines, don't append a diary.
One line per shipped feature; how it works goes in `docs/ARCHITECTURE.md`, test
narratives in the commit message. This repo is public; no credentials, customer
data or staff names here.

_Last updated: 2026-12-19_

## Snapshot

- **Branch:** `master` is the live line and is pushed straight to (the user's
  choice); feature sessions work on their own `claude/*` branches cut from `master` and are merged back into it.
  Older feature branches (`feature/hr-system`, `feature/hr-manager-and-reports`,
  `feature/oct-19-arabic-evidence-leave`) are merged and kept only for history.
- **Live:** everything below is deployed once the push of 2026-12-17 (legacy cleanup, the whole UI sweep and the follow-ups) has built on Vercel.
- **Hosting:** Vercel Hobby; server functions in `bom1` (Mumbai, `vercel.json`), next to the Supabase database (`ap-south-1`). Before 2026-12-09 they ran in `iad1` (Washington) and every query took about 1 s.
- **Database:** production only, migrations applied up to
  `20261219120000_employee_inquiries` (new `EmployeeInquiry` table and its two enums; applied 2026-12-19).
- **Health:** `pnpm exec tsc --noEmit -p .` passes. `pnpm lint` has 0 errors and 4 warnings
  (`<img>` in `ComplaintCard.tsx`). `pnpm build` passes. The build ignores lint.
- **Tests:** none. Changes are verified by hand in the browser and with
  throwaway scripts; record what was checked in the commit message.

## Recently shipped (newest first)

- 2026-12-19: **Employee inquiries and suggestions** (client request). Technicians and the inventory manager have "My Inquiries" (list with status and reply, "New" form: Inquiry / Suggestion, subject, message up to 2000 characters, always named); ADMIN (under HR) and HR_MANAGER have an "Inquiries" inbox (filter by status and type, sender name and role) and a detail page with ONE editable reply and Open / Answered / Closed (who replied and when is kept; a stale form is refused). New messages notify ADMIN + HR_MANAGER, a reply or status change notifies the sender. The sender may delete their own message while it is Open with no reply. New table `EmployeeInquiry` (hand-written additive migration). Checked as admin in the browser with tagged test rows (all deleted with their notifications and logs): inbox, filters, the bell notification opening the detail page, first reply (status switched to Answered by itself), edited reply + Closed, missing id, other roles' URLs refused, detail page at 375 px; the sender form's layout and validation on a throwaway route, and its real action refusing an admin. Sender actions (create, validation, delete own / not another's, no delete once answered, stale form, HR manager close, notifications and links) checked with a script calling the same server code with real technician / inventory manager / HR manager ids. Not opened in the browser: the senders' own pages and the HR manager's inbox (no login for those roles).
- 2026-12-19: **Private complaints: building typed by the customer** (client request). `/private-complain` has a plain optional "Building Name" text box (max 200) instead of the building list; it is stored as text with `buildingId` null and never linked or matched to a company building by name (lists, Customers, Usage by Building, rename count; the backfill script skips private complaints). A private form opened before the deploy still posts a list id and is linked as before. Private 24h duplicate rule: same phone + apartment (+ same typed name, any case, if given). `/complain` is unchanged (list building required and linked). Checked on the dev server with tagged test complaints (deleted by id): typed and empty building through the form, duplicates refused at intake and at the video step, public free text / no building refused, the typed name on the admin complaint page and the private list, found by search; the building 14 filter excluded a private row typed with that building's exact name. In the lists a typed name is found with the search box (the emirate/building buttons cover listed buildings only). Not checked in the browser: the public form's own UI (needs photo + video), Usage by Building with a real usage entry on a private complaint.
- 2026-12-19: **Restock several items on one invoice** (client request). New page `…/restock/multiple` ("Restock Several" in the admin and inventory manager sidebars, a "Restock several items" button on Restock Costs, a link on the single Restock page): a line per item (quantity checked against the item's unit, amount as printed on the invoice; an item may appear once, up to 30 lines), one VAT setting with a running Net / VAT / Total, one supplier, one note and ONE bill upload. `restockMultipleItems` uploads the bill once and writes one ADD restock per line in one transaction, all sharing the bill file (the file is deleted if the save fails); same logs and low-stock checks as the single restock, which is unchanged. Restock Costs still lists one row per item and marks rows of one invoice "Shared invoice · N items"; Replace bill and the Edit dialog's bill replacement now swap the bill on every live line of that invoice (and say so), the old file is deleted only when nothing refers to it, voiding a line keeps the file. Checked as admin with temporary items (all deleted): a 3-line restock with one PDF (stock up by each quantity incl. 7.5 m, 3 rows with the right Net / VAT / Total and the same bill), Replace bill on one row swapped all 3 and removed the old file, voiding one line kept the file, the Edit dialog replaced the bill on the 2 live lines and left the voided one on its file. The inventory manager's page was not opened (no account to sign in with).
- 2026-12-18: **Direct "Replace bill" button for restock bills** (client request: revised supplier invoices). On Restock Costs every plain restock has a small "Replace bill" ("Attach bill" when it has none) under its bill link; on a purchase order page every delivery has the same button, which replaces the bill of all lines of that delivery. A focused dialog shows the current bill and a file picker (same shrink/type/size checks as the restock form). Admin only (`replaceRestockBill`; the inventory manager gets no button); nothing but the bill changes; the old file is deleted once nothing refers to it; logged as `RESTOCK_BILL_REPLACE` / `PO_DELIVERY_BILL_REPLACE`. The Edit dialogs can still replace it too. Removing a bill without a replacement is not offered (owner's decision). Checked as admin with temporary data (all deleted): replace and attach on restocks, replace on a 2-line delivery, new bill opens from the row, old files gone from storage, quantities and stock unchanged. The inventory manager's page was not opened (no account to sign in with).
- 2026-12-17: **Skeleton loading screens + streaming on the heavy pages** (perceived speed; no query changed). The 25 dashboard `loading.tsx` spinners are page-shaped skeletons (`components/skeletons/`; `RouteSkeleton` picks the shape from the URL; `PageLoading` is gone). The complaints lists, All Items, Restock Costs, Salary Summary, Technician Report, Private Earnings, Customers and Attendance render their header first and stream the data in a `<Suspense>` below it (header 2 to 4 times sooner on the dev server, e.g. Restock Costs 1.6 s to 0.4 s). Convention: ARCHITECTURE, "Loading states". Checked as admin only; the technician, HR manager and inventory manager pages were not opened.
- 2026-12-17: **Click feedback on every save** (no query-speed change). Every button that calls a server action now shows a spinner and
  is disabled until the server answers, so it cannot be submitted twice, and a failure leaves the form as it was with the translated error toast
  (shared `PendingButton`, `usePendingAction`, `AsyncAlertDialog`; rules in ARCHITECTURE, "Save feedback"). Confirm and delete dialogs stay open with a spinner
  instead of closing at once; forms that navigate away on success (new item, purchase order, return, request, employee, public complaint forms) stay
  pending until the page changes (they could be sent twice); the complaint "Assign" button now says whether it worked. Instant (optimistic, rolls back on
  failure): marking a notification read (page list and bell), the bell's mark all read, and moving an item group up or down. Checked in the browser
  with temporary data only (all deleted): double clicks gave one request, forced failures kept the form and showed the toast.
- 2026-12-17: **Technicians can request more than is in stock** (owner's request). The "cannot request more than available" limit is gone (form and server); out-of-stock items (0 stock) are listed in the request menu as "out of stock (0 pcs)" and can be requested too. Such a line stays Pending and can only be approved whole once stock covers it (no partial hand-over). The form shows a non-blocking note; approver cards show "In stock X, short by Y" with Approve disabled (the server still refuses atomically); the technician's list says "Waiting for stock". No schema change.
- 2026-12-17: **Private Complaints pages are private by default**. The `*IsPrivate` lists (admin + technician) open with
  Type = Private when the URL has no `type`; "All" is the explicit `type=all` there, so All and Public stick across refresh,
  back and paging. Normal complaints pages unchanged.
- 2026-12-17: **Compact status chips + wrapping table headers**. The complaints lists' status summary is one row of
  colour-coded chips again (green, yellow, red, grey; same counts) instead of four big tiles; `TableHead` no longer forces one
  line, so two-word headers wrap and columns shrink to their data (every table and `DataGrid`).
- 2026-12-17: **Items list: confirm before a bulk "Move selected"** ("select all" picks every item, and a move has no undo).
- 2026-12-17: **UI sweep, wave 2 (Batches 1 to 6) + four fixes**. Every dashboard page is on the
  UI standard (`PageHeader` strip, `p-4 space-y-4`, table cards, `EmptyState`, full width except forms): complaint lists (status
  summary, filters card; full-word column headers) + complaint detail header (Batch 1), inventory lists and reports (2), inventory
  forms, item detail, requests and dialog widths (3), HR pages, employees list and create form (4), employee profile shell and
  tabs (5), technician pages, notifications, Buildings, Private Earnings (6). No behaviour change, except the items list gained a
  "New Item" link in its strip. Fixes: Restock Costs failed on the dev server with "syntax error at or near $1" (raw query
  fragments; see ARCHITECTURE), complaint list sort trims leading spaces, one `h1` per page (layout header title is a `<p>`),
  the Public / Private badge shows once on complaint detail. Each batch checked as admin in the browser (desktop + 375 px);
  see "Known issues" for what was not.
- 2026-12-16: **UI sweep, Batch 0 (shared parts)**: new `PageHeader`, `EmptyState` / `EmptyRow` and a dashboard `error.tsx` (message + "Try again", Arabic), three hand-written `loading.tsx` copies replaced by `PageLoading`; Suppliers and Buildings ported as the reference (their "no data" state is now the standalone card instead of a table row). Usage is in ARCHITECTURE, "UI standard". `app/(auth)/login/loading.tsx` still has its own spinner on purpose (not a dashboard page).
- 2026-12-16: **Batch T: shared list grid + complaints paged on the server**: `DataGrid` (`components/ui/data-grid.tsx`, shadcn `Table` + TanStack Table) replaces react-data-table-component on complaints, employees, customers and items (click-to-sort, rows per page, selection, page / size / sort in the URL, whole-row links); the dependency, `styled-components` and `DataTableRowNav` are gone. The 16 complaint lists now filter, count, sort and page in Postgres (`lib/complaints-list-server.ts`; same rows, order and counts as before on 444 compared cases) and gained a search box and a Public / Private filter; emirate / building / dates live in the URL too. Complaints page: about 148 KB of HTML in a production build instead of carrying 2.8 MB of row data. Checked as a temporary technician, HR manager and inventory manager (see the commit).
- 2026-12-16: **Legacy cleanup (no behaviour change)**: one shared dashboard shell (`dashboard/components/shell/`: `RoleLayout`, sidebar, header, logout; per-role menus in `role-nav.ts`) replaces four copies; header avatar shows initials instead of a remote stock image; typed session (`types/next-auth.d.ts`), 0 lint errors; letterhead PNG moved out of `reportActions.ts` (PDFs identical); emirates list and a technician's stock come with the server render instead of on-mount server actions; unused `@prisma/adapter-neon`, `@auth/prisma-adapter`, `@prisma/extension-accelerate` removed; template comments deleted; README rewritten. Checked in the browser as admin and as a temporary technician (all sidebar pages, bell, emirate filter, role guards).
- 2026-12-10: **Pictures fixed**: every `next/image` picture was broken because Vercel's Hobby image-optimization allowance ran out (402 `OPTIMIZED_IMAGE_REQUEST_PAYMENT_REQUIRED`); `images.unoptimized` in `next.config.ts` now serves them straight from Supabase / `public/` (full-size files, no resizing).
- 2026-12-09: **Speed: server in Mumbai + instant click feedback**: functions moved to `bom1` next to the database; sidebars use `<Link>` (no more full page reloads), a top progress bar and dimmed row on every click, 22 more `loading.tsx` screens, notifications open at once (read saved in the background), bell + sidebar badges share `GET /api/dashboard/status`, complaint-page saves refresh in place. See ARCHITECTURE, "Navigation and loading". Not yet measured on Vercel itself.
- 2026-12-09: **Whole-row links in tables + no em/en dashes**: a row that leads somewhere opens on a click anywhere in it (Ctrl/Cmd/middle click = new tab; buttons, checkboxes and links inside the row still work on their own), via `LinkRow` / `DataTableRowNav` in `components/ui/link-row.tsx`. All em and en dashes were removed from UI text, PDFs, Excel, docs and comments (empty values show "-"); old stored notes keep their dash and are still parsed.
- 2026-12-09: **Leave requests: edit and delete**: HR/admin can edit or delete any request (stale-edit and overlap guards, logged); employees can edit their own waiting one; an edited signed request is marked "Edited after signing".
- 2026-12-08: **QA/review fixes (round 3)**: leave-salary payments became instalments (+ clearance-PDF section), legacy inventory requests follow building renames, technician year total merges overlaps, Excel/PDF wording fixes.
- 2026-12-08: **Job title on the HR profile**: editable by HR/admin, shown in the profile header and on the technician report.
- 2026-12-08: **Technician activity report**: daily / weekly / monthly / custom / yearly report per technician (jobs, visits, hours, attendance, materials, penalties, bonuses) with PDF and Excel.
- 2026-12-08: **Itemised allowances**: recurring housing / transport / phone / other allowances plus incentive and overtime payments, used by payslips, Salary Summary and clearance form.
- 2026-12-08: **Ticket period on airline tickets**: required start/end year (e.g. 2026-2027) on every saved ticket.
- 2026-12-08: **Leave salary records in HR**: per-employee, per-year leave salary due / arrears / payments, HR-wide page with PDF + Excel, and a "Leave salary paid" column in the Salary Summary.
- 2026-12-07: **Faster multi-complaint PDFs**: photos fetched 8 at a time; new "Include photos" checkbox on Reports.
- 2026-12-07: **Buildings by id**: rename a building; complaints and inventory requests link to it by `buildingId` and show its current name; old rows backfilled (plan mode); duplicate names refused.
- 2026-12-07: **Private-job amounts as labour + VAT = total**: 5% / 0% VAT on private charges, Private Earnings and its Excel show the breakdown, admin-only amount on the single-complaint PDF.
- 2026-12-07: **Stock movements linked to their request**: new approvals carry `requestId`; "Request #N" in item history and Transactions, movement shown on request cards.
- 2026-12-07: **Inventory QA/integration fixes**: capped lists with "showing newest N" notices, aggregate-based Restock Costs totals, unit-change locking, features made to work together.
- 2026-12-07: **More units + admin-defined units**: Gallon, Carton, Roll, Box built in; admins add custom units on a Units page.
- 2026-12-07: **Purchase returns**: send received PO goods back to the supplier (stock, value and Restock Costs follow; admin can void).
- 2026-12-06: **Inventory list downloads**: PDF and Excel on every inventory list, filtered as on screen.
- 2026-12-06: **Technician returns**: technician returns stock to the warehouse; admin/manager confirm (partial accepted quantity) or reject.
- 2026-12-06: **VAT on restock costs**: 5% / 0% VAT, incl./excl. entry, Net / VAT / Total in Restock Costs and Excel.
- 2026-12-06: **Admin edits of warehouse records**: edit/void restocks, PO deliveries and POs after the fact.
- 2026-12-06: **Request date filter + multi-item requests**: Dubai-day filters on every request list; one request can hold several items (approve whole or per line).
- 2026-12-06: **Stock adjustments + full item edit**: counted-quantity adjustment with reason; quantity no longer edited directly.
- 2026-12-06: **Item search, item-groups tree, minimum stock levels**: search on All Items, nested groups, low-stock notification and Low Stock page.
- 2026-12-06: **Notifications + purchase orders/suppliers**: bell and Notifications page for all roles; suppliers and POs with delivery, cost + bill and PDF.
- **Earlier (before 2026-12-01)**: private complaint form with optional building/photos/video, Private Earnings page + Excel, restocks require cost + bill (Restock Costs report), buildings deactivated not deleted, private complaint lists, DB-read role checks, Dubai dates, complaint video evidence, Arabic message dictionary, leave requests with signatures, joint letters, salary summary.

## Known issues / tech debt

- UI sweep, verification pass on merged master (2026-12-17, local dev server): every sidebar page of all four roles, complaint
  detail, item and PO detail, PO new/edit, create employee and all 13 profile tabs return without error and with one `h1`; other
  roles are refused admin URLs; technician, HR manager and inventory manager pages fit 375 px; no server errors. Not checked: the
  Arabic toggle (Google Translate does not run in the browser pane), the employees "Delete Selected" dialog after the merge (auto
  mode blocks opening it; Batch 4 opened and cancelled it), and the chips / wrapping headers / private-default follow-ups only by
  their own sessions (not in that pass).
- 28 old complaints (13 test or unidentifiable names) stay unlinked to a building and show their own text. Buildings re-created from old names are inactive with the canonical name chosen in the plan (styles are inconsistent, e.g. "HAFEET TOWER 6" vs "HAFEET TOWER -7"): rename them on the Buildings page if wanted, linked records follow.
- One duplicate-name pair of buildings exists (one inactive); `createBuilding` can no longer add another. There is no unique index (the pair would block it); name checks run under an advisory lock instead, so a direct database write could still duplicate.
- The Prisma client no longer uses the Accelerate extension (it did nothing with a `postgresql://` URL). If Vercel's `DATABASE_URL` were ever a `prisma://` Accelerate URL, restore `withAccelerate()` in `lib/prisma.ts`.
- The complaint lists keep the `createdAt >= 2026-01-01` cutoff (`COMPLAINTS_LIST_CUTOFF`, `lib/complaints-list.ts`); older complaints never appear in dashboards.
- No complaint since 2026-01-01 is assigned to anyone, so the lists' "assigned to me first" order and yellow highlight were checked only in code, not with live data.
- `reportActions.ts` is still one ~65 KB file (assets moved out; the report code itself was not restructured).
- No automated tests.
- Admin-only corrections of past restocks (`updateRestock`) validate the quantity's unit in the form schema and re-check it in the transaction only when the quantity changes.
- The Requests / Returns status-tab counts and date filter work on the loaded rows (newest 2,000 + all pending); older rows need the Excel download (also capped, with a note).
- Notification titles/messages are stored in English and not run through `translateMessage` (only the Google-Translate toggle translates them).
- `InventoryTransaction.billPath` has no index: the Restock Costs "Shared invoice" count and the "is the old bill still used" check scan the table (fine at today's few thousand rows; add an index by hand-written migration if it grows).

## Open questions / waiting on the client

- Supplier return: how should a *replacement* work? Today the PO stays Received, so a replacement is a new PO or a restock.
- Old restocks (before VAT) and private amounts (before VAT) show "-": is a 5% estimate wanted?
- Private complaint PDF: should it show the amount at all (it does now, admin-only, page 2), and do staff type it incl. or excl. VAT?
- Technician report: is the 12-hour cap on a counted visit right, and should technicians be asked to end their visits? (About 1 in 7 recorded visits was never ended or ran days.)
- Job titles: nobody has filled them in yet (the report shows "-").
- Minimum stock levels: no item has one yet (Low Stock → Set minimums).
- "ppv" on airline tickets was never explained; tickets use generic value/notes.
- Once allowances are itemised, should the old lump-sum allowance be locked (today a warning shows if both exist)?
- Is a ticket list page / export wanted? None exists.

## Next up

- Check the live site after the 2026-12-17 deploy by hand: the Arabic toggle on the new pages, and (still from 2026-12-09)
  speed in `bom1`, notification clicks, complaint-page saves and the non-admin roles.
- Playwright smoke tests (idea in `TODO.md`).
- Building-link phase 3: stop reading the text `buildingName` column (kept as a snapshot, never dropped) once the 28 leftover rows are dealt with or accepted. Re-run the plain backfill dry run first: rows filed by old code meanwhile have only the text.
- Decide whether leave requests and request approved/rejected should also notify (new inventory requests and returns already do).
- Technician report ideas not built (not asked): a report for non-technician staff, a manual daily note, a combined all-technicians table.
