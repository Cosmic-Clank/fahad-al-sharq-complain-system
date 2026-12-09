# Current state

Where the project stands right now. **Read this at the start of a session; update
it at the end of any session that changed something** (see "Keeping the docs
current" in `CLAUDE.md`). Keep it short: replace stale lines, don't append a diary.
This repo is public — no credentials, customer data or staff names here.

_Last updated: 2026-12-09_

## Snapshot

- **Branch:** `master` is the live line and is pushed straight to (the user's
  choice); feature sessions work on their own `claude/*` branches cut from `master` and are merged back into it.
  Older feature branches (`feature/hr-system`,
  `feature/hr-manager-and-reports`, `feature/oct-19-arabic-evidence-leave`) are
  merged and kept only for history.
- **Database:** production only, migrations applied up to
  `20261209010000_add_leave_edit_marker`.
- **Health:** `pnpm exec tsc --noEmit -p .` passes. `pnpm lint` fails with 37
  `no-explicit-any` errors (mostly `(session.user as any)` in layouts, login and
  `reportActions.ts`) plus 5 warnings. `pnpm build` passes. The build ignores lint.
- **Tests:** none. Changes are verified by hand in the browser and with
  throwaway scripts; record what was checked in the commit message.

## Recently shipped (newest first)

- 2026-12-09 — **Leave requests can be edited and deleted** (branch `claude/leave-edit-b48711`; client request; **not deployed, not pushed**). Migration
  `20261209010000_add_leave_edit_marker` (additive, applied to production: 3 nullable columns on `LeaveRequest`). ADMIN / HR_MANAGER: **Edit** (type, dates, reason, note, status of a decided
  request) and **Delete** (confirm) on every card in the Leave tab and the Leave Requests list; the employee: **Edit request** on their own waiting request. Stale edits refused (`updatedAt`),
  overlaps refused under the leave lock, every change logged old → new. A signed request whose type/dates are changed keeps its signature but is marked "Edited after signing" (list + Leave Form PDF;
  original signed content stored); an employee's own edit re-signs instead. Attendance and the technician report read leave live; the Salary Summary does not read leave requests at all.
  Also fixed: `saveAirlineTicket` / `deleteAirlineTicket` now revalidate the HR manager's Tickets page. Checked with a scratch script against real actions on temporary users (65 checks, incl. races, wrong
  roles, readers, PDF; all temp rows deleted, leave count unchanged); **UI not exercised in a browser**. Arabic added for the new messages, display not checked.
- 2026-12-08 — **QA round 3 fixes** (branch `claude/qa3-fixes-bf73c9`; the independent QA of the HR / buildings / inventory work, 14 findings; **not deployed, not pushed**).
  **Leave salary payments are now instalments** (migration `20261208060000_add_leave_salary_instalments`, additive, applied to production: new table `LeaveSalaryInstalment`; the
  leave-salary table was empty, so nothing was migrated). Every payment is its own row with its own date: "paid so far" and status derive from the rows, the Salary Summary's
  "Leave salary paid" = instalments dated in the month (a later payment never changes an earlier month; a backdated one only moves its own month); the old `paidAmount` / `paymentDate`
  columns stay as a cache the server keeps equal to the instalments. The employee tab has an **Add a payment** dialog (amount defaults to the whole rest = "mark as paid"; date, note), a
  **Payments** list with delete (logged) and the edit form no longer edits payments. A save from a stale edit form is refused (the form carries the row's `updatedAt`). Total paid can't
  exceed due. **Clearance PDF**: new "Leave Salary - HR records" section (due / paid / outstanding per year + totals), the automatic accrual kept and labelled as an estimate, and the
  form now paginates. **Buildings**: legacy inventory requests (text in `reason` only) are mapped to their building by id in Usage by Building, also after renames (former names read from the
  rename log; none exist in production today), and counted in the rename dialog; `createBuilding` writes `BUILDING_CREATE`; name checks and the allowance-overlap check run under advisory locks;
  `getEmirates` / `getBuildingsByEmirate` give the public only active buildings. **Technician report**: the Year total merges overlaps across the year (months now add up to it); `?year=abc` no
  longer puts NaN in the list; the Excel failure toast says Excel. **Other**: the Salary Summary Excel lost its "Total allowances" column (rows now add up to Gross; the screen and PDF never had
  it), editing a ticket with no period leaves it empty with a "Use suggestion" button, and a PDF report says so when photos were left out. **Not done on purpose:** no unique index on the building
  name (the existing duplicate pair would block it; the advisory lock covers the app's own writes). Checked: tsc, lint (37, none new), build; 111 checks with the login stubbed against the real actions
  on temporary data (all deleted by id, counts 0): the stale-form repro, Oct 1,000 → Nov 2,500 (Oct stays 1,000), backdated payment, over-pay / future / 3-decimal / role refusals, 4-way races for
  paying the rest, same-year creates, stale edits, overlapping allowances and same-name buildings (exactly one winner each), clearance PDF text + 3-page overflow, legacy requests through two
  renames, year-total merge (300 random years), `?year=` variants, the skipped-photos note. Real Salary Summary for Oct–Dec 2026 identical to the old code (byte for byte). **Not checked:** the
  dialogs in a signed-in browser (only the real component rendered to HTML with fixture rows), the PDFs as images, Arabic display, the Excel/PDF buttons' click path, any Vercel timing.
- 2026-12-08 — **Job title on the HR profile** (same branch as the technician report; the client approved adding it). New nullable `EmployeeProfile.jobTitle`
  (migration `20261208050000_add_employee_job_title`, additive, applied to production, no row touched or backfilled; DB CHECK: trimmed, 1–100 characters when set).
  HR Profile tab has a **Job Title** field (admin + HR manager via `upsertEmployeeProfile`: `requireHrAccess`, Zod `jobTitleSchema` in `lib/hr-job-title.ts` — whitespace
  collapsed, ≤ 100 characters, empty clears; a form opened before this change that does not send the field leaves the title alone; `HR_JOB_TITLE_UPDATE` activity entry
  `"old" -> "new"` only when it changed). The profile header (both route trees) shows it when set; the **Technician Report** header prints it, or "—" when empty (it used to print
  "Technician"). Checked: tsc, lint (37, none new), build, the column + CHECK exist in production (read-only), the Zod rules on sample strings. End-to-end on a temporary employee (login stubbed, 23 checks, user + its log rows deleted by id afterwards): set, edit (old -> new log), same value after normalising (no log), form without the field keeps the title, 101 characters refused, 99/100 accepted, newline/tab collapsed, Arabic title, whitespace clears, DB CHECK refuses empty / padded / 101 characters, an ADMIN target refused and untouched, the report header shows the title and "—" when empty or no profile, a non-EMPLOYEE refused by the report. Not checked in a browser.
- 2026-12-08 — **Technician activity report** (branch `claude/technician-report-fec69d`; client request HR #7: a daily / weekly / monthly / yearly employee report
  with dates, employee name and job title). **No migration, nothing is typed in:** it is compiled from what is already recorded (visits, responses, materials,
  attendance, leave, penalties, bonuses). New **Technician Report** page in the admin HR sidebar and the HR manager sidebar (`…/hr/technician-report`,
  `hr_manager/technician-report`): pick a technician (EMPLOYEE accounts) and Day / Week (Mon–Sun) / Month / Custom range (≤ 366 days) / Year, in Dubai days.
  Day-to-custom: header (employee, job title, period, generated-at), attendance figures, jobs / visits / hours / days with visits, one row per job worked (date(s),
  building + apt, description, visits, time, current status, materials with units, the technician's own notes trimmed to 300 characters) and a materials summary.
  Year: one row per month (jobs, visits, hours, days present, leave days, penalties count + AED, bonuses AED) + year totals. On screen, **Download PDF** (landscape
  for the job list, page numbers) and **Download Excel** (second sheet = materials). See ARCHITECTURE → "Technician activity report" for the exact definitions.
  **What the real data looks like (read this before trusting "hours"):** a "visit" is a Start/End tap pair; the median visit lasts about 3 minutes and about 1 in 7
  (588 of 4,286 recorded) was never ended or ended days later (e.g. one technician's 2026: 160 of 399 visits not timed). Hours therefore only count visits that ended within 12 h, with overlaps
  counted once, and the report says how many visits were not timed. **Also empty in production today:** attendance entries (6 rows for technicians), materials logged on
  complaints (0 rows), penalties and bonuses (0 rows for technicians) — so those columns show zeros/"—" until the staff use them. **Job title:** at first the HR profile had no such field and the report printed "Technician"; see the next entry (a real, editable title now exists). Checked: tsc, lint (37, none new),
  build; 224 cross-checks against independent SQL over 16 real technician/period cases (day, week, month, custom, year, midnight boundaries, leave spanning a year end,
  attendance rows) incl. every job row; 53 checks of the report builders on made-up rows (materials, units, notes, attendance rules, penalties, bonuses, merges); the real
  server actions with the login stubbed: PDF text read back, Excel read back, refusals (EMPLOYEE role, no session, bad ids/dates/ranges); timings below; the page rendered
  in the browser pane through a temporary no-login route (since removed). Timings from a dev machine to the production database (not Vercel): month of the busiest technician
  (181 jobs) 0.6 s compile + 0.14 s PDF (41 KB) / 0.05 s Excel (16 KB); a 366-day range of the busiest technician (~900 jobs) 1.4 s PDF (245 KB) / 1.0 s Excel (57 KB); year
  summary 0.4–0.8 s. **Not checked:** the real signed-in pages and the download click (no password typed; the download button was clicked on the temporary route and
  refused for lack of a session, as it should), the PDF as an image (no renderer; text + layout only), an `HR_MANAGER` login (role covered by the shared `requireHrAccess`),
  Arabic display (dictionary entries only), materials / penalties / bonuses / attendance-heavy periods against real rows (none exist; covered by made-up-row checks).
- 2026-12-08 — **Itemised allowances** (branch `claude/hr-tickets-allowances-607000`; client request #6: clear allowance options with details and amounts —
  housing, transportation, bonuses, incentives, phone, overtime). Before: one lump-sum number `EmployeeProfile.allowances` (every month, retroactive)
  plus `Bonus` rows (month + amount + note). Now (migration `20261208030000_add_itemised_allowances`, additive, applied to production): new table
  `EmployeeAllowance` for **recurring** allowances (housing / transportation / phone / other with a custom name; amount in whole fils, details, first month,
  optional last month; counts only in months it covers, so past months never change; one per type for overlapping months), and `Bonus.kind`
  (BONUS / INCENTIVE / OVERTIME, default BONUS) so the existing per-month payments table also carries **incentives and overtime**. The old lump sum is
  untouched and still counted, shown as "General allowance (not itemised)" (set it to 0 once itemised ones replace it; a warning shows if both exist). New
  **Allowances** tab on the employee profile (admin + HR manager). Payslip lines, the Salary Summary (screen / PDF / Excel: Housing, Transport, Phone,
  Other & general, Bonuses, Incentives, Overtime) and the clearance form use them; gross = basic + all allowances + bonus + incentive + overtime. Existing
  figures do not change: summaries of the last 6 months for all 26 staff were identical before/after (1,308 values), and 20,000 random payslips match the old
  formula. Checked: tsc, lint (37, none new), build, scratch script (86 checks, temp employee, deleted). Not checked: the pages in a signed-in browser.
- 2026-12-08 — **Ticket period on airline tickets** (branch `claude/hr-tickets-allowances-607000`; client request #5: specify the payment year, e.g.
  2026–2027). `AirlineTicket` got two nullable columns `periodStartYear` / `periodEndYear` (migrations `20261208020000_add_ticket_period` +
  `20261208020100_fix_ticket_period_check`, additive, applied to production; the second tightens the CHECK, whose first version let a half-filled
  pair through). The Tickets tab shows a **Period** column "2026–2027"; the form has start + end year (end follows start + 1 until edited by hand,
  range 2000–2100, end ≥ start, at most 5 years later); **required on every new or edited ticket**, so the form refuses a save without it. Tickets
  recorded before this keep NULL and show "—" until someone edits them (no backfill; editing pre-fills the ticket's own year as a suggestion).
  The pre-existing `year` column is untouched. There is no ticket list page, PDF or Excel in the system, so there was nothing else to extend.
  Activity log records period old → new. Checked: tsc, a scratch script against the real action (temporary employee, deleted): default, custom,
  same-year, 7 refusals, old ticket edit, DB CHECK, log text.
- 2026-12-08 — **Leave salary records in HR** (branch `claude/hr-leave-salary-ae90fa`; client request: specify the leave salary, the year it
  belongs to, arrears/accruals, and the payment date). New table `LeaveSalaryPayment` (migration `20261208010000_add_leave_salary_payment`,
  additive, applied to production, table empty). One record per employee per **entitlement year**: leave days, basic-salary snapshot, daily rate
  (basic ÷ 30), **leave salary amount** (suggested basic ÷ 30 × days, editable), **arrears** (days + AED owed from earlier years, settled with
  that record), **paid so far** and **payment date** (Dubai date of the latest payment, empty while unpaid), notes. Status is derived, never
  stored: nothing paid = Accrued, some = Partly paid, all = Paid. New **Leave Salary** tab on the employee profile (admin + HR manager: add / edit /
  mark paid with a date / delete only while nothing is paid; cards for total due, paid, unpaid/arrears total; PDF + Excel statement) and an HR-wide
  **Leave Salary** page (sidebar for both roles; filter by year and status, totals, PDF + Excel with the same filters). The **Salary Summary** screen,
  PDF and Excel got a "Leave salary paid" column = leave salary paid with a payment date in that month; it is shown beside the payslip figures and is
  **not** added to gross/net (those are unchanged). The older automatic "Leave Salary" card on the HR Profile tab (1 month basic per completed year,
  override, leave-salary penalties) is untouched and shown on the new tab for reference only; the new records do not reduce it. No leave-balance
  tracking exists in the system, so arrears are entered values (hint: basic ÷ 30 × arrears days). Checked: tsc, lint (37, none new), build, a
  scratch script (login stubbed, temporary users/records, all deleted) with 129 checks against the real actions — formula vs exact BigInt maths on
  5,000 random cases, accrued / arrears / paid-with-date / partial / pay-the-rest / edit amount, 27 refusals (future date, negatives, 3 decimals,
  duplicate year incl. two simultaneous creates, paid > due, wrong role / no session / stale-role token), DB check constraints, activity-log
  old → new text, filters, Excel read back cell by cell, PDFs via `pdftotext`, salary-summary column — plus the real HR-wide view rendered to HTML
  and the real employee-tab component in the browser pane (fixture rows on a temporary route, since removed: live suggestion, "Use formula", mark-paid
  dialog; the save was refused for lack of a session, as it should). **Not checked:** the real signed-in pages and a real save from the browser
  (no password typed), the PDFs as images (text only), Arabic display (dictionary entries only), an HR_MANAGER login in a browser (role covered by the script).

- 2026-12-07 — **Much faster multi-complaint PDFs + "Include photos" option** (branch `claude/report-speed-9f59cc`; client complaint that building
  reports were very slow). Cause: `reportActions.ts` fetched, downscaled and embedded every photo one at a time (~2 s each), so a building with
  215 photos took ~7.5 min (past the serverless limit). Now all photos a report needs are fetched + downscaled up front, 8 at a time
  (`prefetchPhotos`), and the pages are built in the same order from the results — same layout, same skip-on-failure, same 15 s per-photo
  timeout, plus a 150 s overall photo budget (photos not started by then are left out and logged). Applies to the filter, date-range and
  single-complaint PDFs. The **Reports** screen has an **Include photos** checkbox (default on): off → no complaint/response photos are
  fetched (the complaint page says "Photos not included in this report."), signatures and everything else stay; the server validates the flag
  with Zod. No migration. Supabase Storage image transformations were checked and **not used** (Pro includes only 100 origin images a month, then
  $5 per 1,000; a single building report is 50–215 photos; with the spend cap on, going over means a grace period / restrictions, not a bill).
  Timed on production data from a dev machine (not Vercel), seconds before → after → no photos: 45 complaints/22 photos 46 → 4.1 → 1.7;
  204/59 123 → 6.5 → 2.4; 357/215 446 → 16 → 4.2; one complaint with 8 photos 13.9 → 1.3. PDFs compared with the old code: same page count, same text
  (only the "Time worked" of still-open complaints, which is computed from "now"), byte-identical photo streams. **Not checked:** the checkbox in a
  signed-in browser (only rendered to HTML: present, ticked), the PDF as an image, timings on Vercel itself.
- 2026-12-07 — **Unmatched building names: plan mode + duplicate-name guard** (branch `claude/building-unmatched-246cec`). (1) `createBuilding`
  now refuses a name another building (active or inactive) already has, ignoring case and extra spaces (Arabic message; it returns
  `{success, message}` and the dialog toasts it instead of throwing). (2) `scripts/backfill-building-links.ts --plan <file>` applies a
  reviewed plan to the old rows the automatic matching leaves alone: creates the missing buildings **inactive** (only if no building has that
  name), links rows by setting only `buildingId` where it is NULL, dry run by default, idempotent, undo file (created building ids + linked
  row ids; `--undo` also removes the created buildings nothing points to), `--verify-plan` read-only. Plan files hold real names, so they live in
  `scripts/backfill-output/` (gitignored). Checked: tsc, lint (37, none new), build, 42 checks of the plan mode on temporary rows (dry run,
  apply, reuse of an existing name, idempotency, undo incl. a created building another row now uses, 10 refusal cases, no other column
  incl. `updatedAt` changed). **Applied to production on 2026-12-07** (user-reviewed plan): 35 inactive buildings created (16 Dubai,
  18 Sharjah, 1 Ajman — all inactive, so not on the forms; 62 buildings now), 9,465 complaints + the duplicate-name request (linked to the
  active building) linked by `buildingId` only. Verified read-only against a before-snapshot: every other column of every touched row identical
  (hash), every row's building = its approved mapping, remaining unlinked = 28 rows / 13 test or unidentifiable names. **Not checked:** the
  Add Building dialog in a browser.

- 2026-12-07 — **Complaints and inventory requests linked to their building by id** (branch `claude/building-link-c5610d`; follows the
  building rename). Migration `20261207070000_add_building_links` (nullable `buildingId` + index + FK `ON DELETE RESTRICT` on `Complaint`
  and `InventoryRequest`; applied to production, no row changed). New complaints (public forms post the id; a form opened before the
  deploy still posts the name, resolved to the one active building with it) and new requests store the id plus the name as a text
  snapshot. Every screen, filter, report and export shows the building's **current** name and filters by id (see ARCHITECTURE →
  Buildings); a row not linked yet falls back to the old exact-name match, so nothing that matched before stops matching (checked on real
  data: all 99 report building choices, previews, emirate/building filters and Usage by Building give the same results as before).
  **Old rows are NOT linked yet:** `scripts/backfill-building-links.ts` was dry-run on production (2026-12-07): complaints 15,384 rows —
  5,783 match a building exactly (21 names), 0 by spelling, **9,493 match none (78 names; latest filed 2026-09-21)**, 108 have no building;
  inventory requests 37 — 34 exact, **1 ambiguous** (two buildings share its name, one inactive), 2 stock. Not applied, waiting for the
  decisions below. Until old rows are linked, a rename splits them from the building (the rename dialog warns with a count).
  Checked with tsc, lint, build, 81 checks against the real actions on temporary rows, 23 checks of the backfill script (apply, refusal,
  idempotency, undo, only `buildingId` changes), the real private form in the browser. **Not checked:** signed-in dashboard pages in a browser.

- 2026-12-07 — **Edit a building's name** (Buildings page → "Edit" per row; client request). `renameBuilding` (ADMIN, Zod, unique among buildings
  case-/space-insensitively, `BUILDING_RENAME` activity "old → new", revalidates the forms). There is no owner field on buildings, so only the name is editable.
  Complaints and inventory requests store the building **name as text** and are deliberately **not** rewritten: old records keep the old name (complaint
  lists/detail/PDFs, Private Earnings, Usage-by-Building rows, the building and emirate filters on complaint tables — an old-name complaint no longer
  matches its emirate filter). `/api/complaints` and the video-upload route now refuse a building name that is not currently an active building (an
  open form with the old name asks the user to reload). Not yet checked against the live DB (see the session report).
- 2026-12-07 — **Private-job amounts as labour + VAT = total** (UAE VAT 5%; branch `claude/private-jobs-vat-7a19f9`; client request "modifying
  reports so that the amount is displayed as: labor/work value + tax"). On a private complaint the admin types the amount and picks **VAT 5% / No
  VAT (0%)** and **"the amount I enter includes / excludes VAT"** (same `VatFields` as restocks), with a live Labour / VAT / Total; the server
  recalculates with `lib/vat.ts` and stores `chargedAmount` (still the **VAT-inclusive total**, so nothing that read it changed) next to new
  nullable `chargedVatRate` + `chargedVatAmount`. **Private Earnings** (rows, month cards, by-month table) and its **Excel** show Labour / VAT /
  Total; charges recorded before VAT have **no breakdown**: shown as "—" with the total only, counted in the Total but never in Labour/VAT, and
  listed on their own line ("Jobs without a VAT breakdown"). Editing such an old charge defaults to "Not recorded", so a plain edit never invents a
  VAT (the admin can pick 5%/0% to add one; once set it can't go back). The **single-complaint PDF** (page 2) now has an "Amount charged to
  customer" panel — **admins only** (that action is also open to technicians, who never get it) and only for a private complaint with an amount;
  the multi-complaint PDFs exclude private complaints, as before, so the amount appears in no other PDF. Activity log: "old -> new" with labour/VAT.
  Migration `20261207050000_add_private_charge_vat` (2 nullable columns + a check constraint; applied to production, **no row updated** — there
  were no recorded charges at all at the time). Checked with tsc, lint (40, none new), build, and a scratch script (login stubbed, temporary private
  complaints, all deleted with their log rows) running 253 checks against the real actions: 105 / 100 / 105.01 / 100.10 incl and excl, 0%, zero,
  the 1,000,000 cap, 44 amount × mode × rate cases against `computeVat`, every refusal (bad/missing rate or mode, negative, too high, NaN, non-private,
  missing, EMPLOYEE, no session), the legacy path, the DB check constraint, the activity-log text, Earnings totals as before/after deltas and against an
  independent SQL sum, the Excel (month and all) read back, and the PDF text via `pdftotext` for admin / 0% / legacy / no amount / non-private /
  EMPLOYEE (no charge text). In the browser pane (not signed in, no password typed) the real card component and the real Earnings page (rendered to
  HTML by the script) were viewed on a temporary route (since removed): live preview, the "Not recorded" default, the three-line footer. **Not
  checked:** the real signed-in pages and the real toast flow after a save, the PDF as an image (no renderer; text and layout numbers only), Arabic
  display (dictionary entries only), an `INVENTORY_MANAGER`/`EMPLOYEE` login on the complaint page (the card is admin-only by code).

- 2026-12-07 — **Item movement details: stock movements linked to their request** (branch `claude/movement-request-link-47be8f`; client request
  "linking the history with the Request"). **New approvals only** — nothing old was changed, back-filled or guessed at. Every stock-out written
  by an approval (single request, one line of a multi-item request, "Approve all", "Approve remaining") now carries `InventoryTransaction.requestId`.
  Item history and **All Transactions** show "Request #N" (+ "(group #G)") on those rows with building, flat, who it is for, reason and approver,
  as a link to that request (`…/requests?request=N`: just that request, or all items of its group, whatever its age, with a ring on the card and a
  "Show all requests" link); older rows look exactly as before. **Request cards** (admin + inventory manager, single and group lines) show
  "Stock movement: -5 pcs · time · Item history · Transactions" once approved; "Item history" jumps to that row on the item page. Transactions has
  `?request=N` (a chip + "Show all transactions") and the Transactions PDF/Excel have a **Request** column, the request details in Notes, and a
  "Request: #N" filter line when filtered. Migration `20261207040000_inventory_transaction_request_link` (nullable `requestId`, index, FK `ON DELETE SET NULL`;
  applied to production, no row updated). Nothing else moves stock because of a request: complaint usage only reduces the technician's own stock and
  writes no `InventoryTransaction`, so there was nothing else to link; the technician's own request page was left alone (they can't open item history).
  Checked with tsc, lint (40, none new), build, and a scratch script (login stubbed, temporary items/requests/group as the `test` employee, all deleted)
  against the real actions: single approve, group approve-all, one line then approve-remaining, short-stock group (nothing written), reject, double approve,
  stock/technician-stock deltas, request list/focus readers, the export (xlsx read back, pdf generated), plus a second script that rendered the real
  Transactions page (admin + manager, plain / `?request=` / junk), item history and the request cards to HTML on temporary linked rows (all deleted;
  a read-only count afterwards: 240 transactions, none with a `requestId`, as before). **Not checked:** no real browser (the pane wasn't signed in, no
  password typed) — so the look/spacing and the click-through (`target:` ring on the item-history row) were never seen; no real `INVENTORY_MANAGER` login
  (that role only ran through the render stub / stubbed approver); the PDF's look; Arabic rendering (dictionary entries only).

- 2026-12-07 — **Review fixes for the integrated inventory work** (branch `claude/review-fixes-2-40f87a`; fixes for an independent review of
  the integration). User-visible: **Restock Costs** totals, month table and Excel/PDF now come from database aggregates over *all* rows, and
  the list shows only the newest 2,000 rows with an amber "Showing the newest N of M …" notice (PDF: 5,000, Excel: 20,000, with the same
  note in the file); a month with only returns shows its negative Net/VAT; a return of a delivery recorded before VAT no longer inflates
  the "older restocks without VAT" note (it has its own note); an impossible date in the URL (`?from=2026-02-30`) is ignored with a message
  instead of crashing; the Restock Costs PDF works with one date box empty. **Requests, Returns, Purchase Orders and Purchase Returns**
  pages and downloads are capped too (requests/returns: newest 2,000 + every pending one, whole multi-item requests; POs 500; purchase
  returns 1,000) with the same notice and correct counts. A part quantity can no longer get past a unit switch (PO deliveries are checked
  against the item's *current* unit; request / return / order-line / restock / adjustment / usage / minimum / delivery-edit saves lock the
  item row and re-read its unit; the unit change locks it too); float leftovers (2.9999999) no longer block switching to a whole-number
  unit; custom-unit short labels are unique ignoring case (also in the database); an item that is in a *pending* technician return can't
  be deleted (clear message); the single-request approval card shows custom unit labels; adjustment rows print "->" in PDFs and a note with
  line breaks no longer triggers the "text this PDF cannot show" footer. Migration `20261207030000_inventory_unit_label_unique` (unique
  index, applied to production — there were no custom units, so no clash). Checked with tsc, lint (40, none new), build, and throwaway
  scripts against temporary rows (all deleted): aggregates vs row totals on real data, the lock interleavings incl. 16 concurrent
  request-vs-unit-change races, PO receive refusal, delete-with-pending-return, label uniqueness, PDF footer, exports. No browser run.

- 2026-12-07 — **Inventory features integrated** (branch `claude/integration-2-c88b00`: technician returns, purchase returns,
  units, downloads merged together). Made them work together: purchase returns validate and print quantities with the item's
  unit (custom units incl.; a return line's custom unit is read from its order line's snapshot), the Transactions type filter,
  item history, badge and exports know "Supplier return" (`lib/inventory-transactions.ts`), Restock Costs return rows carry
  units and the Restock Costs PDF has a Type column and the purchases-minus-returns line, and the **Purchase Returns** list has
  Download PDF / Excel. No migration. Checked with tsc, lint and build only (no browser run against these changes).

- 2026-12-07 — **More units + admin-defined units** (branch `claude/inventory-units-387201`; client request "Gallon, Carton, Roll, Piece,
  Meter, Box, Other — any new option can be added"). Built-ins: Piece, Meter (as before) + Gallon, Carton, Roll, Box; decimals
  allowed for Meter and Gallon only (Roll = whole rolls). **Units** page in both inventory sidebars (admin + inventory manager): add a
  unit (name, Arabic name, short label, Arabic short label, "allow decimals"), rename/edit, deactivate/reactivate, delete if unused. The
  unit picker on New Item / Edit Item lists built-ins + active custom units; every quantity path (new item, edit, adjust, restock,
  requests, technician returns, complaint usage, PO lines/deliveries, delivery/restock edits, minimums, low stock) uses the one helper for
  "decimals allowed?" and printing, so labels also show in transactions, reports, PDFs and Excel. Changing an item's unit is refused when
  it would leave part quantities in a no-decimals unit. Migration `20261207020000_add_inventory_units` is applied to production
  (enum values GALLON/CARTON/ROLL/BOX/CUSTOM, table `InventoryUnit`, nullable `customUnitId` on `Inventory` and `PurchaseOrderItem`);
  the 191 existing items are all PIECES and unchanged. Tested as admin: a scratch script with the login stubbed ran 112 checks
  against the real actions (an item in every built-in and two custom units — whole and decimal quantities accepted/refused per unit,
  fractional minimums, unit changes both ways incl. refusals with technician stock / pending request/return / open PO line, adjust,
  restock with bill, request → approve → technician stock → return → confirm, complaint-usage validation, PO create/receive with custom
  units, rename, deactivate/reactivate/delete rules, duplicate/built-in name and label clashes, role refusal), and in the browser: Units
  page (add with validation, deactivate), item page + edit dialog (picker, refused change shown), New Item form (Box refuses 2.5, Gallon
  accepts, step follows the unit), All Items, Transactions and Usage by Building with custom labels, Excel (usage, restock costs) and
  PDF (usage, PO) read back. All temporary data deleted (items, units, POs, supplier, storage files, audit-log rows, notifications).
  **Not checked:** any `EMPLOYEE`/`INVENTORY_MANAGER` login (technician request/return/My Stock pages and the manager Units page were only
  type-checked / read; an admin gets Access Denied on the manager page), Arabic rendering of the new labels in the browser (the helper
  supports `"ar"`; pages show the English label and rely on the page translator), the complaint PDF reports with custom units. Code
  written in parallel (e.g. purchase returns) must read units with `...UNIT_SELECT` and pass the row to `formatQty` — the types force this.

- 2026-12-07 — **Purchase returns** (goods received on a purchase order and sent back to the supplier — the client's "cancel a received PO";
  branch `claude/purchase-returns-4516b7`). PO page → **Return to supplier**: pick delivered lines and quantities (≤ delivered minus
  already returned, ≤ warehouse stock), or **Return the whole delivery** per delivery; required reason, date (Dubai, not future, not before the
  delivery), optional credit note (photo/PDF, private bucket like bills). Stock goes down atomically (refused if short), each line writes a
  `PURCHASE_RETURN` transaction, `PurchaseOrderItem.quantityReturned` tracks it and the PO shows "Partly/Fully returned" + a Returned column;
  the PO **status is unchanged**. The value is the delivery's own cost shared by quantity with VAT recomputed at its rate (a full return cancels
  it to the fils). **Restock Costs + Excel**: returns are negative rows, so Net/VAT/Total are net of returns ("Purchases X − returns Y"). New
  **Purchase Returns** list (admin + inventory manager sidebars, date filter), Transactions "Supplier return" filter, PO PDF shows returned
  quantities. Admin can **void** a return (stock put back). A delivery with live returns can't be edited/voided until they are voided.
  Migration `20261207010000_add_purchase_returns` is applied to production (enum value `PURCHASE_RETURN`, tables `PurchaseReturn` +
  `PurchaseReturnItem`, `PurchaseOrderItem.quantityReturned`, nullable `InventoryTransaction.purchaseReturnId`). Tested with temporary items /
  supplier / PO (all deleted incl. audit-log rows and notifications): browser as admin (partial return with credit note, whole-delivery return,
  fully-returned badge + message, void, over-quantity and short-stock messages, Restock Costs totals cancelling to 0.00 with no "-0.00", Purchase
  Returns list + date filter, Transactions filter), the Excel read back from the real export, and ~40 checks through a scratch script with the login
  stubbed (role refusals incl. EMPLOYEE/none and inventory-manager-can't-void, every validation, delivery edit/void refused with live returns and
  allowed again after voiding, 3 concurrent returns → one wins, low-stock alert raised by a return and resolved by its void). The value maths was
  brute-forced (~30,000 assertions). **Not checked:** any real `INVENTORY_MANAGER` login (pages only checked to exist; the role path ran through the
  stub), the PO PDF's look (generated without error, not viewed), Arabic display (dictionary entries checked by script).

- 2026-12-06 — **Inventory list downloads** (branch `claude/inventory-downloads-97145b`). **Download PDF** and **Download Excel**
  on All Items (search + group), Low Stock, Transactions (type), Requests and Returns (status tab + date range), Purchase Orders
  (status + supplier), and a PDF on Restock Costs (it already had Excel). Each file holds every row matching the page's filters, with the
  filter summary and generated-at (Dubai) at the top, page numbers, landscape where wide. One shared helper (`lib/table-export.ts`, see
  ARCHITECTURE → List downloads). Limits: Excel 20,000 rows, PDF 5,000 (clear message beyond). PDFs cannot show Arabic text (Helvetica):
  it appears as "?" with a footnote; Excel keeps it. No migration. Checked as admin against the real data in the browser: All Items
  (all / search / ungrouped), Low Stock (currently empty), Transactions (all / Add), Requests (pending / all / rejected / custom date
  range), Returns, Purchase Orders and Restock Costs, reading the files back (exceljs; PDF page count + text) and comparing row counts
  with the page. **Not checked with real rows:** Returns, Purchase Orders and Low Stock have no data in production yet, and there are no
  item groups or multi-item requests, so those mappings were only type-checked (the shared helper was stress-tested with 600/5,000/20,000
  synthetic rows incl. Arabic); no PDF was looked at as an image (no renderer available); no `INVENTORY_MANAGER` login (the manager
  pages only checked to refuse the admin).

- 2026-12-06 — **Item search** (branch `claude/inventory-search-26661f`). All Items (admin + inventory manager) has a search
  box at the top: case-insensitive partial match on item name or code, over all items (the table already holds every
  item client-side), debounced, with a match count, a "No items match" state and Clear search. `?q=` (and now `?group=`)
  are mirrored into the URL with `history.replaceState`, so refresh keeps them. Also added to the Low Stock table.
  Not added: Transactions, technician pages (no item list there); the request-form item picker already searches name
  and code. No migration; `Inventory.itemName` has no index and none is needed at ~190 items.

- 2026-12-06 — **Technician returns** (items from a technician's own stock back to the warehouse; branch
  `claude/technician-returns-05442f`). Technician: **Return to warehouse** on My Stock (also sidebar "Return Items" /
  "My Returns") — pick items from their own stock (≤ held minus what is already in their other pending returns; decimals
  for metres) + optional note → a **pending** return; their stock is **not** moved or reserved yet (they can still use it on
  complaints; confirming re-checks) and they can cancel it while pending. Admin + inventory manager get an "Item return
  from …" notification and a **Returns** page (amber pending badge in the sidebar; status tabs and the same date filter as
  Requests): **Confirm received** (optionally a lower accepted quantity per item, e.g. damaged, + a note; all items or
  none) or **Reject** (reason); **Record a Return** lets them record one at the counter for a technician (received at once,
  in full). Confirming moves only the **accepted** quantity (decision by the client): it leaves the technician's stock and enters
  the warehouse; whatever was not accepted (e.g. damaged) **stays in the technician's stock**, nothing is written off, and
  the transaction note records accepted vs handed back. The technician is notified how much was accepted and that the rest
  stays with them. It writes a `RETURN` transaction per item that moved
  (shown in Transactions with a Return filter, "+" quantity), logs activity, re-runs the low-stock check and notifies the
  technician. Not a purchase: Restock Costs only reads `ADD` rows and the usage reports read requests, so they are
  unchanged. Migration `20261206330000_add_inventory_returns` is applied to production (enum value `RETURN`, enum
  `InventoryReturnStatus`, tables `InventoryReturn` + `InventoryReturnItem`, nullable `InventoryTransaction.returnId`).
  Tested with temporary items and the `test` account's temporary stock (all deleted, incl. audit-log rows and
  notifications; table counts compared before/after): a scratch script with the login stubbed ran ~60 checks (create
  multi-item, over-held / pending-aware / fractional-pieces / duplicate / empty / zero / over-long refusals, role refusals
  both ways, partial-received confirm, reject, confirm refused after the technician's stock dropped with nothing moved,
  two approvers racing → one wins, cancel, direct return + its refusals, low-stock alert resolved by a return,
  notifications), and the admin pages in the browser (confirm with partial received quantity incl. the over-quantity
  message, reject with reason, date filter, direct-return form incl. decimal metres, Transactions → Return filter, sidebar
  badge). **Not checked:** any real `EMPLOYEE` or `INVENTORY_MANAGER` login (the technician pages were only rendered
  through a temporary admin-only preview page and the inventory-manager page only checked to refuse an admin), My Stock
  after the change, Arabic display (dictionary keys checked by script).
- 2026-12-06 — **VAT on restock costs** (UAE VAT 5%; branch `claude/restock-vat-f77ff9`). Every place a restock cost is
  entered or edited — the restock form, receiving a PO delivery, admin restock edit, admin delivery correction — has a
  **VAT** select (VAT 5% default / No VAT 0%) and **"the amount I enter includes / excludes VAT"**, with live Net / VAT /
  Total. The server recalculates (whole fils, VAT rounded half-up, net + VAT = total) and stores `vatRate` + `vatAmount`
  next to `cost` (which stays the VAT-inclusive total). **Restock Costs** + Excel now show Net, VAT, Total with period
  totals; voided rows stay out, edited rows recalculate. Restocks recorded before this have **no VAT breakdown** (columns
  null, nothing was written to them): they show "—" for Net/VAT, count in the Total only, and a note on the page says
  how many/how much; the admin can add a VAT to one later by editing it ("Not recorded" is the default there so a plain
  edit never invents a VAT). Migration `20261206310000_add_restock_vat` is applied to production (2 nullable columns + a
  check constraint). Tested as admin in the browser with temporary items/supplier/PO/bills (all deleted, incl. their
  audit-log rows): amount incl. VAT, excl. VAT, 0%, awkward amount 10.01 (incl → net 9.53 + VAT 0.48; excl → 10.01 + 0.50
  = 10.51), a restock edit changing 5% → 0%, an old row edited as "Not recorded" and then given 5%, a PO delivery received
  with VAT and then corrected to "excludes VAT", a void (drops out of Net/VAT/Total), report totals, and the Excel
  contents (read back from the real export). The maths was also brute-forced for every amount 0.00–5000.00 AED.
  **Not checked:** any `INVENTORY_MANAGER` login, the PO PDF export, Arabic display
  (dictionary keys checked by script), a PO delivery whose lines are some voided/some not.
- 2026-12-06 — **Admin can edit saved warehouse records** (ADMIN only; branch `claude/admin-warehouse-edits-d4b38e`).
  Restocks: Edit (quantity, total cost ⇄ price per unit, date, supplier, note, replace bill) and Void on each row of
  **Restock Costs**; a quantity change moves stock by the difference (refused if it would go negative). Purchase
  orders: after delivery / closed / cancelled the admin can still edit supplier, dates, notes, prices and quantities
  (never below what was received; items with deliveries can't be removed); each received delivery has Edit
  (quantity, cost, date, note, bill; 0 = voids that line) and Void; order totals and status follow. The restock form
  got an optional Supplier field. Item prices were already editable (item edit dialog). Migration
  `20261206290000_add_restock_edit_fields` is applied to production (7 nullable columns). Tested as admin in the
  browser with temporary items/suppliers/POs/bills (all deleted, incl. their audit-log rows and low-stock
  notifications): restock edit (cost, unit price, qty down, date, supplier, note, bill replaced and old file
  removed), qty up, negative-stock refusal (edit and void), stale-dialog conflict, validation messages, void +
  "Voided restocks" list, PO delivery edits moving the order Partly received ⇄ Received, over-ordered refusal, a
  line zeroed (voided), whole-delivery void (→ Ordered), Closed order delivery edited and voided (→ Cancelled),
  PO edit after delivery (below-received refused, status follows), low-stock notification after a correction.
  **Not checked:** any `INVENTORY_MANAGER` login (creating a temp manager user was blocked, so the manager-side
  refusals were only read in code, not exercised), the PO PDF / Excel export contents (generated from the same
  rows, not opened), Arabic display (dictionary checked by script).

- 2026-12-06 — **Inventory requests: date filter + several items per request** (admin, inventory
  manager, technician; branch `claude/inventory-requests-6f8e81`). (1) Every request list has a date filter —
  Today / Yesterday / This week (Mon–Sun) / This month / custom range or single day, in Dubai days, kept in the
  URL — with a big request count and counts per status. (2) The technician form takes building/flat once and any
  number of item lines; 2+ lines form an `InventoryRequestGroup` of per-item `InventoryRequest` rows (1 line =
  plain request, as before). Approvers see one card per group: approve/reject the whole group (**all-or-nothing**;
  a short item blocks it and is named) or individual lines; a group decided line by line becomes "Partly
  approved". Migration `20261206270000_add_inventory_request_groups` is applied to production (1 table, 1
  nullable column). Tested as admin (browser) with temporary items/requests made as the technician account by a
  scratch script with the login stubbed (all since deleted, incl. their audit-log rows and 3 low-stock
  notifications): date presets and custom/single/reversed/invalid ranges against the real list (counts checked
  independently per Dubai day); 3-line request, group approve (stock, technician stock, transactions, one
  low-stock notification per recipient), group reject with reason, line reject + line approve + "approve
  remaining" → partly approved, a short line blocking a group approve (nothing changed), two approvers racing
  (one wins), validation refusals (duplicate item, over stock, fractional pieces, empty, 31 lines, bad
  building), an old single request approved through the unchanged card, the technician's own list and the
  Usage by Building report (+ Excel/PDF export) with grouped rows. Not checked: the form submitted by an actual
  EMPLOYEE login (no password; only its client-side behaviour as admin, where the action refuses), the
  inventory-manager page opened as `INVENTORY_MANAGER`, Arabic display (dictionary entries checked by script).
- 2026-12-06 — **Stock adjustments + full item edit** (admin + inventory manager, on branch
  `claude/inventory-adjustment-8e8491`): "Adjust stock" button on All Items
  and the item page (counted quantity, required reason, date not in the future, shows system → counted
  → difference); stored as an `ADJUST` transaction. The edit dialog no longer edits quantity (read-only
  with an Adjust link); all other fields editable. Adjustment history card on the item page; Transactions
  list has a type filter and shows before → after, reason and date. Migration
  `20261206240000_add_stock_adjustment_fields` is applied to production (4 nullable columns). Tested as admin with a
  temporary item (since deleted, 4 audit-log rows remain): rename, adjust down / up (also from an All Items
  row), reason-less attempt, future date (blocked in the form), stale-quantity conflict (stock bumped by
  script behind an open dialog: refused, nothing written), crossing the minimum (1 LOW_STOCK notification
  per recipient, resolved when adjusted back above), history card, filtered Transactions list; the
  inventory-manager item and transactions pages refuse an admin. Not checked: the server-side future-date
  refusal (only the form's), an `INVENTORY_MANAGER` login, METERS decimals, Arabic display.

- 2026-12-06 — **Item groups tree** (admin + inventory manager): main groups →
  subgroups to any depth (`ItemGroup`, nullable `Inventory.groupId`; the free-text
  `category` is untouched). **Item Groups** page in both inventory sidebars (collapsible
  tree, add / rename / move / reorder / delete, counts incl. subgroups); tree-aware group
  picker in the new-item form and edit dialog; All Items has a Group column, a group
  filter (includes subgroups, also via `?group=<id>` / `?group=none`) and a bulk "Move
  selected" bar. No real groups exist yet — the client has to build the tree and decide how
  the 6 existing `category` values map onto it. Tested as admin with temporary groups/items
  (since deleted; 13 audit-log rows about them remain): nesting 4 deep, move with subtree,
  duplicate name, non-empty delete, bulk move, new-item form with a group, filter by
  parent and by "not in any group"; cycle / limits / DB guards through a scratch script
  with the login check stubbed. The inventory-manager pages were only checked to refuse an
  admin, not opened as `INVENTORY_MANAGER`; Arabic dictionary checked by script, not viewed.
- 2026-12-06 — **Minimum stock levels** (admin + inventory manager): optional
  minimum per item (new-item form, edit dialog, bulk "Set minimums" tab); at or below
  it, admins and inventory managers get one LOW_STOCK notification (not repeated
  until stock goes back above). **Low Stock** page with on-order quantities and
  "Create purchase order" pre-filled with suggested quantities; red count badge in
  both inventory sidebars, banner + "Low" marker on All Items. No real item has a
  minimum yet — the client needs to fill them in. Tested as admin with a temporary
  item/supplier/PO (since deleted): set minimum, drop to it → 1 notification per
  recipient with role links, second drop → none, PO delivery above → resolved, drop
  again → new one; page, badge, banner, PO pre-fill, clearing the minimum. Request
  approval and the restock form call the same check but weren't exercised; the
  inventory-manager page was only checked to refuse an admin.
- 2026-12-06 — **Notifications** (all roles): bell in the header + Notifications
  page; `notify()` sends to roles/users, one row per recipient. Low stock is the
  first sender. Tested as admin with temporary notifications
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

- Old complaints/requests are linked to their building (exact matches and the reviewed plan, 2026-12-07). **28 complaints** (13 test or
  unidentifiable names, e.g. bare plot numbers) stay unlinked and show their own text. Buildings re-created from old names are inactive and
  carry the canonical name chosen in the plan (naming styles are inconsistent, e.g. "HAFEET TOWER 6" vs "HAFEET TOWER -7"): rename them on the
  Buildings page if wanted — linked records follow.
- One duplicate-name pair of buildings exists (one inactive); `createBuilding` can no longer add another. There is no unique index (the pair
  would block it); creates and renames of a name run under an advisory lock instead, so the app can't race itself (a direct database write still could).

- Lint errors above (`any` casts on the session user — `lib/authz` is the typed
  replacement).
- `ComplaintsTable` hard-codes `createdAt >= 2026-01-01`; older complaints never
  appear in dashboards.
- `reportActions.ts` is one ~143 KB file with embedded assets.
- `README.md` is still the create-next-app template.
- No automated tests.
- Admin-only corrections of past restocks (`updateRestock`) still validate the quantity's unit in the form schema and re-check it in the transaction only when the quantity changes.
- The Requests / Returns status-tab counts and date filter work on the loaded rows (newest 2,000 + all pending); older rows need the Excel download (also capped, with a note).
- React hydration warning on pages with react-data-table pagination (All Items,
  …): its pagination renders differently on the server (no window width). Harmless,
  the table re-renders on the client.
- Notification titles/messages are stored in English and not run through
  `translateMessage` (only the Google-Translate toggle translates them).

## Open questions / waiting on the client

- Technician report: nobody has filled in a **job title** yet (existing profiles are empty; the report shows "—"). Ask whether the 12-hour cap on a counted visit is right, and whether technicians should be asked to end their visits (a third of one technician's 2026 visits were never ended or ran days).
- "ppv" on airline tickets was never explained; tickets use generic value/notes.

## Next up

- Phase 3 can start (stop reading the text column) once the 28 leftover rows are dealt with or accepted. Re-run the plain backfill dry run
  after the deploy of this branch: rows filed by the old live code meanwhile have only the text.
- **Right after deploying `claude/building-link-c5610d`** (the old live code writes text-only rows until then), from the project folder:
  1. `pnpm exec tsx scripts/backfill-building-links.ts` — dry run, writes nothing; check the counts.
  2. `pnpm exec tsx scripts/backfill-building-links.ts --apply --allow-partial` — links every row that matches exactly one building
     (only once the user has agreed to link while unmatched/ambiguous names remain; without them, plain `--apply` refuses).
  Keep the file it saves in `scripts/backfill-output/` (undo: `--undo <file> --apply`). Idempotent: it only touches rows with
  `buildingId IS NULL`, so it can be re-run any time. Unlinked rows never break a page: they show their stored text, "—" when empty.
- Phase 3 (stop reading the text column; it is kept as a snapshot, never dropped) only once no row with a name is left unlinked.

- Client to confirm how a *replacement* after a supplier return should work: today the PO stays Received (the supplier owes nothing more), so a replacement is a new PO or a restock.
- Client fills in minimum levels (Low Stock → Set minimums).
- Ask the client whether the 5% estimate for old restocks (before VAT was added) is wanted — today they show "—". Same question for private-job amounts entered before VAT (none existed on 2026-12-07).
- Ask the client whether the individual private-complaint PDF should carry the amount at all (it now does, admin-only, page 2) and whether the amount typed is usually the labour value (EXCL) or the all-in price (INCL, the default).
- Technician report ideas not built (not asked): a report for non-technician staff, a manual daily note, a combined all-technicians table.
- Next inventory request from the client's list (the orchestrating session knows the numbering).
- Decide which existing events should also notify (new inventory request,
  leave requests, request approved/rejected, …).
