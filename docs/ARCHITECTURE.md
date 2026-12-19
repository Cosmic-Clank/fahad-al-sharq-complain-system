# Architecture

How the system works, domain by domain. `CLAUDE.md` has the rules and commands;
`docs/STATE.md` has what is happening right now. Update this file when a flow,
model or convention changes.

The app serves one facilities-maintenance company in the UAE (Dubai/Sharjah):
customers file maintenance complaints, technicians work them, a storekeeper runs
inventory, and HR runs attendance/payroll paperwork. Live at `fahadalsharq.com`.

## Roles and dashboards

| Role | Dashboard | Can do |
|---|---|---|
| `ADMIN` | `/dashboard/admin` | Everything: complaints, employees, customers, buildings, reports, inventory, HR, private-job earnings |
| `EMPLOYEE` (technician) | `/dashboard/employee` | Work complaints, reports, request stock, own stock, own leave, own passport request, send inquiries / suggestions |
| `INVENTORY_MANAGER` | `/dashboard/inventory_manager` | Items, restock (+costs), transactions, usage report, approve requests, send inquiries / suggestions |
| `HR_MANAGER` | `/dashboard/hr_manager` | HR only: employee profiles (read-only list), attendance, alerts, salary summary, leave, technician report, inquiries inbox |

`/dashboard` (and `/login` when already signed in) redirects by role (`lib/role-home.ts`). Every role's `layout.tsx` is one line,
`<RoleLayout role=...>` (`dashboard/components/shell/`): the role check, sidebar, top bar (title, notification bell, initials
avatar, name) and logout are shared. What differs per role lives in `shell/role-nav.ts` (`ROLE_SHELLS`): the top-bar title,
sidebar width and the sidebar groups and items (the nav map; the quickest way to see a role's features). A menu item with
`badge: "lowStock" | "returns"` gets a `SidebarCountBadge`; the sidebar only queries the counts when one of its items has a badge.
`session.user.role` / `.username` are typed in `types/next-auth.d.ts`. HR_MANAGER pages re-use the admin HR pages through
`ProfileShell` / `AlertsView` / `SalarySummaryView` with a role-aware base path.

**Guards (three layers, all required):** role layout → `withRole([...], Page)` on
every page (`lib/page-guard.tsx`) → `requireRole` / `requireHrAccess` at the top
of every server action (`lib/authz.ts`). The role is read from the DB per
request, not trusted from the JWT. Unauthenticated exceptions by design: the
public complaint API routes, `buildingActions.ts` (building lists for the public
forms) and `login/actions.ts`.

## Complaints

**Intake (public, no login):**
- `/complain` (normal) and `/private-complain` (private job, sets `isPrivate=true`)
  post to `app/api/complaints/route.ts`; an API route, not a server action.
- Validation: Zod, UAE phone regex, then the building and 24h duplicate rules of `lib/complaint-intake-server.ts`
  (`resolveIntakeBuilding`, `findRecentDuplicate`; `/api/complaints/video-upload-url` runs the same two before handing out the
  upload URL, so nobody uploads a large video only to be refused).
- **Normal form (`/complain`): a building from the list is required and linked.** It posts `buildingId` (the picker shows names;
  `BuildingsCombobox` searches the name through cmdk `keywords`); the API also accepts a bare `buildingName` from a form opened before
  that change (resolved to the one active building with exactly that name, else refused). Inactive buildings are refused. It stores
  `buildingId` + the name as a text snapshot. One complaint per building+apartment per 24h (429). Free text is never accepted here.
- **Private form (`/private-complain`): the building is typed, optional, never linked** (since 2026-12-19; private jobs are for
  outside customers whose buildings are not in the company's list). A plain text input "Building Name" (trimmed, max 200) posts
  `buildingName`; stored as `buildingId = null`, `buildingName = <text>` (`""` = none, shown as "-"), with no lookup. A `buildingId`
  still posted by a private form opened before that change (it picked from the list) is linked as before (inactive refused, the
  building+apartment duplicate rule). 24h duplicate rule for typed / no building: same phone number + apartment among private complaints
  without a listed building, and, when a building name was typed, the same name ignoring case. The video-upload step gets
  `isPrivate`, the typed name and the phone so it can check the same; an old form that sends neither id nor name is let through there.
- **Private complaints may leave out the building, photos and video** (since 2026-11-29). Anything a private complaint does attach is
  validated the same way. `isPrivate` comes from the form itself, so anyone posting to the API with `isPrivate=true` gets the relaxed
  rules (typed building, no evidence); without it the list building is required.
- Evidence rules (`lib/complaint-evidence.ts`, `isEvidenceRequired`): normal
  complaints need ≥1 photo + exactly 1 video. Photos
  go through the API to bucket `complaint-images`. The video goes browser →
  Supabase directly via a signed URL from `/api/complaints/video-upload-url`
  (`lib/upload-complaint-video.ts`, XHR progress); only the path is posted, the
  API checks it exists and deletes it if the complaint is rejected.

**Status is computed, never stored**: no `WorkTimes` → Incomplete; the LATEST work time (by `date`, then `id`) has
`endTime` → Completed; otherwise In Progress (labelled **"Pending"** in the nav). In the lists this rule is SQL
(`lib/complaints-list-server.ts`, a `DISTINCT ON` of each complaint's latest work time); elsewhere it is computed in code.

**Lists (paged in the database since 2026-12-16):** the 16 list routes (admin + technician, normal + `*IsPrivate`)
render `ComplaintsTable` (server; it builds the `PageHeader` title per status, and `privateNav` marks the `*IsPrivate` routes,
which open on Type = Private with the same titles) with the page's `searchParams` → `getComplaintsPage` (`lib/complaints-list-server.ts`)
→ `data-table.tsx` (client, `DataGrid` in server mode). Only ONE page of rows reaches the browser (it used to be every
complaint, about 2.8 MB of row data). Everything is in the URL: `page`, `size` (10-50), `sort` (`id` / `-id`, any column),
`emirate`, `building` (building id), `from` / `to` (Dubai days), `type` (`public` / `private` / `all`), `q` (id, customer, phone,
email, building, apartment, description, assigned username); `parseComplaintListParams` (`lib/complaints-list.ts`) validates
them. Filter changes go back to page 1 and navigate with `router.replace` (no history entry), so the back button from a
complaint returns to the same page, sort and filters. Rules kept from the old browser-side list (an old-vs-new compare
script matched ids, order and counts on 444 cases, 2026-12-16):
- only complaints created **on/after 2026-01-01** (`COMPLAINTS_LIST_CUTOFF`);
- the viewer comes from `requireRole` (never the URL); admins and technicians both see every complaint, the ones assigned
  to the viewer sort first (default order: mine first, then newest; a column sort keeps that only as the tie-break);
- emirate / building filters match the complaint's **effective building** (its `buildingId`, else the one building whose
  current name is exactly its text), emirate compared case-insensitively; the building buttons come from the server for
  the emirate in the URL;
- the Status Summary counts are for the current filters (and the list's own status), from one `GROUP BY status` query.
The "Private Complaints" nav pages (`*IsPrivate`) are private by default (owner's request, 2026-12-17): with no `type` param
`parseComplaintListParams(sp, { defaultType: "private" })` applies Private to the rows, paging, status chips and exports. The
Type select there writes `type=all` for "All" (a missing param would fall back to Private), so All and Public survive refresh,
back and paging. Normal pages are unchanged (no `type` = all; `type=all` is accepted and means the same).

**Working a complaint** (`ComplaintDetailPage.tsx`, actions in
`dashboard/components/actions.ts`): admin assigns (`assignComplaintToUser`);
technician starts work (`addStartWorkTime`), ends it with worker + customer
signatures (`addEndWorkTime`, PNGs validated by `isValidSignature`), adds
responses with photos, and logs stock used from their own stock
(`addComplaintInventoryUsage`). Admin-only on private complaints: "Amount charged
to customer" (`ComplaintChargeCard` / `complaint-charge-actions.ts`) feeding the
**Earnings** page (`admin/private-earnings`; a job counts in the month it was
completed, else filed). See "Private-job charges (labour + VAT)" below.

**Reports:** `dashboard/components/reportActions.ts` builds complaint PDFs
(by filter / id / date range). It is ~65 KB, **never read it whole**; grep for the function and read line ranges.
The letterhead drawn on every page is a PNG data URL in `lib/pdf-assets/report-header.ts` (`REPORT_HEADER_PNG_DATA_URL`).
Only `generateComplaintPdfById` (one complaint, 2 pages) can contain a private complaint; the filter/date-range PDFs exclude
private ones (`buildWhere`). That action is also open to technicians, so it adds the "Amount charged to customer" panel (top of
page 2) only when the caller is an ADMIN, from a separate query, and only for a private complaint that has an amount.
Photos in the PDFs: **never fetch them one by one while drawing**. `prefetchPhotos(urls, include)` downloads + downscales (sharp, 900px, q72)
all the photos a report needs (every complaint photo + the first 3 per response, `complaintPhotoUrls`) 8 at a time with the usual 15 s timeout per
photo and a 150 s overall budget, keeping only the downscaled bytes; the page builders then call `photos.embed(doc, url)` in the original
order. `includePhotos: false` (the report screen's "Include photos" checkbox, Zod-checked in `generateComplaintsPdfByFilter`, passed through
`generateComplaintsPdfByDateRange`) skips every fetch and draws "Photos not included in this report." instead of the thumbnails. Supabase Storage
image transformations were evaluated and rejected: Pro includes 100 origin images/month then $5 per 1,000, and one report already needs more than 100.

**Private-job charges (labour + VAT)**: mirrors the restock VAT design (`lib/vat.ts`, `VatFields.tsx`):
- `Complaint.chargedAmount` is, and always was, the **VAT-inclusive total** (so nothing that read it changed); `chargedVatRate`
  (5 or 0) and `chargedVatAmount` (AED) are nullable and set together (DB check constraint; VAT ≤ total); labour = total − VAT, never stored.
  Both null = recorded before VAT existed: no breakdown, nothing estimates one. `chargedAt`/`chargedByName` are rewritten on each save.
- `setComplaintCharge(complaintId, amount, vatRate, vatMode)` (`complaint-charge-actions.ts`, ADMIN via `requireRole`) takes the amount
  as typed + `vatRate` + `vatMode` (`INCL`/`EXCL`) and recomputes with `priceAmount`/`computeVat` (whole fils, half-up, net + VAT = total);
  client numbers are never stored. A VAT choice is required unless the row already has an amount but no breakdown ("Not recorded": keeps the
  total only, so a plain edit of an old charge never invents a VAT); once a breakdown exists it can't go back. Clearing nulls all four
  fields. `logActivity` records `old -> new` with labour/VAT (`chargeText` in `lib/private-charge.ts`).
- `lib/private-charge.ts` (client-safe) holds `chargeFigures` (labour/VAT/total of a job, null when no breakdown), `chargeTotals` (period
  totals in whole fils: jobs with a breakdown → labour + VAT = total, jobs without → total only, grand total = both) and `chargeText`.
- **Earnings** (`admin/private-earnings`): rows show Labour / VAT (rate) / Total; month and all-time cards show "Labour + VAT = total" plus a
  line for older amounts; the footer has a "Jobs without a VAT breakdown" row when there are any; the by-month table has Labour, VAT,
  "Without VAT breakdown" and Total columns (labour + VAT + without = total). `buildEarningsWorkbook` (Excel) has Labour, VAT rate, VAT, Total
  columns, "-" for old amounts, numeric cells, and the same three total lines + a note. Totals are computed from the job rows (every private
  complaint, uncapped; there are only a handful).

## Inventory

- `Inventory` items have a **unit of measure**; all quantities are `Float`. See "Units of measure" below.
  Display with `formatQty(qty, item)` (`lib/inventory-units.ts`); any `select` for display must include
  `...UNIT_SELECT` (`unit` + `customUnit`). Compare with `QTY_EPSILON`.
- **Request → approve flow** (several items per request: see "Request groups" below): employee creates `InventoryRequest` (building
  dropdown, `location` = flat, `technicianName`) → admin/inventory manager
  approves in a transaction: conditional `updateMany` decrements stock (fails if
  insufficient), writes a `REQUEST` transaction (with `requestId`; see "Movement ↔ request link" under Request groups), upserts `EmployeeInventory`
  (the technician's own stock) → technician logs usage per complaint.
- In practice one storekeeper account makes nearly all requests on behalf of
  technicians. The form posts `buildingId` (or the stock option); the row stores `buildingId` + a text snapshot.
  Unlinked rows: `buildingName` `""` = technician stock, `null` = legacy row whose
  building was typed into `reason`; `lib/inventory-request-building.ts` maps
  legacy text (aliases) for the **Usage by Building** report
  (`UsageByBuildingReport.tsx` + `inventory-report-actions.ts`).
- **Restock** requires total cost (AED) + bill (photo/PDF, shrunk in browser by
  `lib/shrink-image.ts`). Bills go to the PRIVATE bucket `inventory-bills`, shown
  only via 1-hour signed links (`lib/inventory-bills.ts`). **Restock Costs**
  report lists them; restocks before 2026-11-07 have no cost/bill.
- **Restock several items on one invoice** (`lib/multi-restock.ts` = line schema, max 30 lines, messages, client-safe; UI `MultiRestockForm.tsx`, pages
  `admin/inventory/restock/multiple` and `inventory_manager/restock/multiple`, a static segment next to `restock/[id]`; "Restock Several" in both
  sidebars, a button on Restock Costs, a link on the single Restock page). Lines = item + quantity (`isValidQtyForUnit` with the item row) + amount as
  printed; an item may be on one line only; one VAT setting (rate + incl/excl), supplier, note and bill for the whole invoice. `restockMultipleItems`
  (`inventory-actions.ts`, ADMIN / INVENTORY_MANAGER like `restockInventoryItem`): prices every line with `computeVat` in fils (like a PO delivery),
  uploads the bill ONCE, then one transaction (`lockInventoryItems` on all ids, units re-read, `increment` each stock, `createMany` one ADD row per line
  with the same `billPath`, `supplierName`, notes and `createdAt`, `purchaseOrderId` null); a failure deletes the uploaded file. Afterwards one
  `INVENTORY_RESTOCK` log per item (naming the invoice total) and `checkLowStock` for all. So these are ordinary restocks everywhere (Restock Costs,
  totals, item history, Edit/Void per row); **plain restock rows sharing a `billPath` = one invoice** (`sharedBillCount` on Restock Costs rows,
  "Shared invoice · N items").
- **Restock VAT** (`lib/vat.ts` = rates, maths, messages, Zod fields, client-safe; UI `VatFields.tsx` = the VAT select +
  Net/VAT/Total preview): `InventoryTransaction.cost` is, and always was, the **VAT-inclusive total**; `vatRate` (5 or 0,
  percent) and `vatAmount` (AED) are nullable and set together; net = cost − vatAmount (never stored). Rows recorded
  before VAT existed have both null = "no breakdown" and nothing estimates one. Every action that writes a restock cost
  (`restockInventoryItem`, `receivePurchaseOrderDelivery`, `updateRestock`, `updatePurchaseOrderDelivery`) takes the amount as
  typed plus `vatRate` + `vatMode` (`INCL`/`EXCL`) and recomputes with `computeVat`/`priceAmount`, client numbers are
  never stored. Maths is integer fils: INCL vat = round(total × r ⁄ (100+r)), EXCL vat = round(net × r ⁄ 100), half-up, the
  other figure by subtraction, so net + VAT = total exactly. A PO delivery has one VAT setting for the whole delivery (one
  bill), applied per line. Editing: "Not recorded" is offered (and is the default) only for a restock/delivery that has no
  breakdown, so a plain edit doesn't invent one; a cost added to a restock that had none requires a VAT. Restock Costs
  (`restock-cost-actions.ts`) and the Excel (`buildRestockCostWorkbook`) get Net/VAT/Total per row; rows without a breakdown show "-" and
  are in the Total only, with a note of their count and amount (restocks only; a return of such a delivery is counted in its own note).
  **Period totals and the by-month table are database aggregates** (`loadAggregates`, one raw SQL query grouped by Dubai month and
  restock/return, in whole fils → `totalsFromAggregate` / `restockSummary` in `lib/vat.ts`), never computed from the listed rows: the list
  is capped (page 2,000 rows, PDF 5,000, Excel 20,000; `rowsShown`/`rowsTotal`/`capped`) and says so (`ListCapNotice`, `cappedNotice` in
  `lib/inventory-export.ts`). Dates in the URL go through `cleanRestockFilters` (`lib/restock-filters.ts`): a non-date is dropped with a note.
- **Buildings** are deactivated, never deleted (`Buildings.isActive`): hidden from new
  complaints/requests, still shown in history and reports. Buildings have no owner field.
  **Records point to their building by id:** `Complaint.buildingId` and `InventoryRequest.buildingId` (nullable FK, `ON DELETE RESTRICT`,
  migration `20261207070000_add_building_links`). Their `buildingName` is a **text snapshot** of the name at filing time (still written,
  NOT NULL on complaints): screens never show it for a linked row. Helpers: `lib/building-link.ts` (client-safe: `LINKED_BUILDING` to
  select, `linkedBuildingName` / `withLinkedBuildingName` = current name else the text, building keys `b:<id>` / `t:<text>`) and
  `lib/building-link-server.ts` (`loadBuildingIndex`, `effectiveBuildingId`, `complaintBuildingWhere`, `findActiveBuilding` for writers).
  **Effective building** of a row (all filters/reports): its `buildingId`; else, for a row not linked yet, the building whose CURRENT name is
  exactly its text if only one building has that name (the old exact-name match, so rows written by the previous app version until the
  backfill re-runs still count); else none, shown and grouped under its own text (e.g. buildings deleted before deactivation existed).
  **A private complaint's typed name never takes the exact-name step**: it is the outside customer's own building, so it stays under its
  own text (`t:<text>`) even when it equals a building's name (`effectiveBuildingId` with `isPrivate`; `complaintBuildingWhere`, where a
  `t:` key whose text is a building's name means only the private rows; the `unique_names` joins in `lib/complaints-list-server.ts` and
  Customers; the rename dialog's "stored only by name" count). Usage by Building labels such a group "<name> (private job)". In the
  complaint lists the emirate/building buttons cover listed buildings only: a typed name is found with the search box (it matches the
  building text). The complaint report's building choices skip private complaints anyway.
  Where it is used: complaint lists (emirate/building buttons filter on ids), complaint detail, complaint report (building choices are keys:
  every building by current name + leftover unlinked texts; preview, apartments and all PDFs), Customers (raw SQL, same rule), Private
  Earnings + Excel, delete-complaint log, inventory request cards/lists/exports, transaction → request link, Usage by Building (grouped and
  filtered by key; a bare name in an old `?building=` link still works) + its Excel/PDF. Renaming a building (`renameBuilding`) therefore
  shows the new name on every linked record; the rename dialog warns with a count when the building still has rows stored only by name.
- **Linking old rows: `scripts/backfill-building-links.ts`** (`pnpm exec tsx scripts/backfill-building-links.ts`, loads `.env`, uses
  `DIRECT_URL`). Dry run by default; `--apply` links rows with `buildingId IS NULL` and a non-empty name, per distinct name: exactly one
  building with that exact name, else exactly one equal ignoring case/extra spaces; several = ambiguous, none = unmatched, both left alone
  and listed on the console. `--apply` is refused while ambiguous/unmatched rows exist unless `--allow-partial`; `--only-name "<text>"`
  (repeatable) narrows it. It writes ONLY `buildingId`, with raw SQL (Prisma's `updateMany` would bump `Complaint.updatedAt`), in batches
  of 500 each in a transaction, guarded by `buildingId IS NULL AND buildingName = <text>`, and saves the `[rowId, buildingId]` pairs to
  `scripts/backfill-output/` (gitignored) after each batch; `--undo <file> [--apply]` nulls exactly those (skipping rows relinked since).
  `--verify` is read-only. Idempotent: re-run it after each deploy of a version that changes how buildings are written.
  **It never links private complaints** (`"isPrivate" IS NOT TRUE` on every Complaint query, plan mode included): their text is the
  customer's typed building, kept as typed (linking would also replace it on screen with a company building's current name). The dry run
  counts them separately. (On 2026-12-19 no private complaint was unlinked with a name, so this changed nothing that existed.)
  Legacy inventory requests with `buildingName` null (building only in `reason`) are never touched.
- **Legacy requests (text in `reason` only) follow renames, by id, in code.** `legacyBuildingId` (`lib/inventory-request-building.ts`) maps the name the
  `reason` text resolves to onto a building id: the one building whose CURRENT name it is (a current name wins), else the one still-existing building that
  USED to have that name, former names come from the `BUILDING_RENAME` activity entries (`loadFormerBuildingNames`, parsed from `renamed building "old" to "new"`).
  Usage by Building groups/filters them under `b:<id>` (new name), and `countLegacyRequestsByBuilding` adds them to the rename dialog's "stored only by name" count
  (with a note that they still follow the building). No row is written. If neither a current nor a former name identifies exactly one building the request stays
  under its own text. (Production had 0 such requests on 2026-12-08, so this is a guard for rows that may appear from old data, not something visible today.)
- **Building names are not unique in the DB** (one existing pair shares a name, so a unique index on `lower(btrim(name))` cannot be added); `createBuilding` /
  `renameBuilding` run the name check + write in one transaction under `pg_advisory_xact_lock(hashtext('building-name'), 0)`, so simultaneous requests queue up.
  `createBuilding` writes a `BUILDING_CREATE` activity entry. `listEmirates` (`lib/buildings-server.ts`, rendered by `ComplaintsTable`) / `getBuildingsByEmirate` (`dashboard/components/buildingActions.ts`) return only ACTIVE
  buildings to anyone not signed in to the dashboard; a signed-in dashboard role also gets inactive ones (the complaint tables' emirate filter must still reach
  complaints filed for a deactivated building).
- **Plan mode (`--plan <file>`)** handles what the automatic matching leaves alone (buildings dropped from the list long ago, spelling
  variants, one request whose name two buildings share). The plan is reviewed JSON: `buildings` (key, name, emirate) to make sure exist and
  `links` (stored text, tables, target = a plan key or an existing `buildingId`). A plan building is **created inactive** only if no building
  has that name (equal ignoring case/spaces), else reused; a link sets `buildingId` only on rows of the listed tables where it IS NULL and
  `buildingName` is exactly the text. Dry run by default, validated first (unknown key/table, bad emirate, a name two buildings share, a stale
  target name → refused, nothing written), idempotent; the undo file holds the created building ids + linked `[rowId, buildingId]` pairs and
  `--undo` also removes the created buildings no row points to. `--plan <file> --verify-plan` is read-only. Plan files contain real names:
  keep them in `scripts/backfill-output/` (gitignored). `createBuilding` and `renameBuilding` both refuse a name another building has.

**Units of measure** (`lib/inventory-units.ts` = client-safe helpers, `lib/inventory-units-server.ts` = DB lookups,
`lib/inventory-unit-admin.ts` = Zod rules + messages for the Units page, `lib/inventory-unit-safety.ts`; actions in
`dashboard/components/inventory-unit-actions.ts`; page `…/units` for ADMIN and INVENTORY_MANAGER via `UnitsPage`/`UnitsClient`):
- Storage: the Postgres enum `Unit` = `PIECES METERS GALLON CARTON ROLL BOX CUSTOM`. A built-in unit is just the enum value
  (name, Arabic name, short labels and the **decimals** rule live in `BUILT_IN_UNITS` in code: Piece/Carton/Box/Roll whole numbers
  only, Meter/Gallon decimals. Roll is whole rolls, a part-used roll is counted in metres). A unit an admin adds is a row of
  `InventoryUnit` (name, `nameAr`, `shortLabel`, `shortLabelAr`, `allowsDecimals`, `isActive`; case-insensitive unique name via an
  expression index) and the item has `unit = CUSTOM` + `customUnitId` (FK Restrict; check constraint: set exactly when CUSTOM).
  `PurchaseOrderItem` snapshots the same pair. Existing items were not touched (all PIECES).
- Helpers take a `UnitRef` = built-in enum value | an item row (`{ unit, customUnit }`) | a resolved `UnitInfo`. It is deliberately **not**
  a bare string/Prisma `Unit`, so `formatQty(q, row.unit)` for an item that might be CUSTOM does not compile. Read units with
  `...UNIT_SELECT` / `include: WITH_UNIT`; for props use `flattenUnit(row)` / `unitRef(row)` (string for built-ins, the row for custom).
  A CUSTOM ref without its data resolves to "units", whole numbers only (fails safe). `formatQty(q, ref, lang?)`/`unitLabel` also give
  the Arabic label (`"ar"`); pages render English labels (the page translator handles the rest), PDFs use `pdfQty` (WinAnsi-safe).
- Forms submit a unit **key** (`"BOX"` or `"CUSTOM:7"`); the server resolves it with `resolveUnitKey` (custom unit must exist and be
  active, unless it is the item's own current unit) and validates quantity/minimum with `isValidQtyForUnit`. Item schemas are built per
  unit list: `inventoryItemSchemaFor(units)` / `inventoryEditSchemaFor(units)`; pages pass `await listUnits()` to the forms.
- Changing an item's unit (edit dialog): refused when the new unit has no decimals and any live quantity has some, stock, technicians'
  stock, pending requests/returns, open PO lines, the minimum (`hasFractionalQuantities`, inside the transaction). Past transactions just print
  in the new unit. A custom unit can't be switched to "no decimals" while items using it hold part quantities; a unit in use can't be deleted
  (only deactivated; deactivated units stay valid on the items that have them but can't be picked). Every unit change is logged
  (`INVENTORY_UNIT_*`).
- When adding a new quantity path: validate with `isValidQtyForUnit(qty, itemRow)`, message `QTY_WHOLE_MESSAGE`, **inside the writing
  transaction after `lockInventoryItems(tx, [itemId])`** (`lib/inventory-lock.ts`, `SELECT … FOR NO KEY UPDATE`, ids in ascending order) with the
  unit re-read there; an item edit / "decimals off" locks the same rows before it checks live quantities, so one of the two always sees
  the other's committed result (read the unit outside the transaction and a switch can slip a part quantity in). "Whole" checks use
  `QTY_EPSILON` (`hasFractionalQuantities`); PO delivery lines are checked against the item's *current* unit, not the line's snapshot.
- Custom-unit name and short label are each unique ignoring case (indexes `InventoryUnit_name_lower_key`, `InventoryUnit_shortLabel_lower_key`);
  a P2002 is mapped back to "name taken" / "label taken".

**Purchase orders** (`lib/purchase-orders.ts` = statuses, labels, messages;
actions in `dashboard/components/purchase-order-actions.ts`,
`supplier-actions.ts`, `purchase-order-pdf-actions.ts`; pages under
`…/purchase-orders` and `…/suppliers` for ADMIN and INVENTORY_MANAGER):
- `Supplier` rows are deactivated, never deleted (like buildings). The old free-text
  `Inventory.supplier` field is separate and not linked.
- `PurchaseOrder` → `PurchaseOrderItem` lines (item name/code/unit snapshotted;
  `inventoryId` set null if the item is deleted). Number shown as `PO-00012`
  (`poNumber(id)`), not stored. Status flow: DRAFT → ORDERED → PARTIALLY_RECEIVED /
  RECEIVED; CLOSED = partly received and the rest isn't coming; CANCELLED = nothing
  received. Lines are editable while DRAFT/ORDERED (ORDERED implies nothing received).
- **Receiving** (`receivePurchaseOrderDelivery`): one interactive transaction that
  first locks the PO row with a conditional `updateMany` on status (so edits, cancels
  and a second delivery serialize), refuses more than is still due, increments
  `quantityReceived` and stock, and writes one `ADD` `InventoryTransaction` per line
  with its cost, the shared bill and `purchaseOrderId` (notes "Received on PO-…").
  So deliveries appear in **Restock Costs**; the PO page groups them back by bill.
- Overdue = `expectedDate` (Dubai "YYYY-MM-DD") before today on an open order.
- `InventoryTransaction.purchaseOrderId` is also set on `PURCHASE_RETURN` rows (goods sent back, see "Purchase returns"): anything that
  lists an order's deliveries must filter `transactionType: "ADD"` (`getPurchaseOrderDetail` and `loadGroup` do).

**Minimum stock levels** (`lib/low-stock.ts` server, `lib/low-stock-shared.ts`
client-safe; actions in `dashboard/components/low-stock-actions.ts`; page
`…/low-stock` for ADMIN and INVENTORY_MANAGER via `LowStockPage`):
- `Inventory.minQuantity` (null = no alert). Low = `quantity <= minQuantity + QTY_EPSILON`
  (`isLowStock`). Set on the new-item form, the edit dialog (omitted field = left
  alone, blank = removed) or the "Set minimums" tab (`setMinimumStock`); whole
  numbers for PIECES.
- **Every write that changes `quantity` or `minQuantity` must call
  `checkLowStock(ids)`** afterwards (today: item create/edit, restock, request
  approval, technician return, PO receive, purchase return create/void, `setMinimumStock`). It notifies ADMIN + INVENTORY_MANAGER
  with `dedupeKey` `LOW_STOCK-<id>` (so once per drop) and resolves the key when the
  item is back above its minimum. Technician-side usage doesn't touch store stock.
- Low Stock page: shortfall, what open POs (ORDERED / PARTIALLY_RECEIVED) still owe,
  suggested order = max(2×min, min+1) − stock − on order (pieces round up); items
  covered by open orders start unticked. "Create purchase order" opens
  `…/purchase-orders/new?items=1,2`, which pre-fills those lines (`getReorderLines`).
- Sidebar "Low Stock" badge (`lowStockCount`, sidebars are async server components),
  banner + "Low" marker on All Items and the item page.

**Stock adjustments** (`lib/stock-adjustment.ts` = shared Zod rules + messages; action
`adjustInventoryStock` in `dashboard/components/stock-adjustment-actions.ts`; UI `AdjustStockDialog.tsx`,
opened from All Items and the item page):
- Quantity is **not** editable in the edit dialog (`inventoryEditSchema` omits it; `updateInventoryItem`
  ignores any `quantity`). Stock changes only via restock, request approval, PO delivery, a technician return, a purchase return (to the supplier) or an adjustment.
- An adjustment is an `InventoryTransaction` of the existing `ADJUST` type: `quantity` = SIGNED difference,
  plus `quantityBefore`, `quantityAfter`, `reason`, `adjustmentDate` (Dubai "YYYY-MM-DD", not future) and
  `recordedByName`. Atomic: inside a transaction it re-reads the item, refuses if the stock no longer equals the
  quantity the user saw, then a conditional `updateMany` on the exact quantity. Then `logActivity`
  (`INVENTORY_ADJUST`) and `checkLowStock`. Only store stock is adjusted, not technicians' stock.
- Reports: Restock Costs only reads `ADD` rows with cost, and usage reports read requests, so adjustments
  aren't counted there. Older "Manual adjustment via edit" rows are plain ADD/REMOVE.
- Transactions page filters by `?type=`; item names are not unique (never were).

**Item search** (`lib/item-search.ts` + `components/ItemSearchBox.tsx`): `?q=` is parsed with Zod (`parseItemSearch`:
trimmed, max 100) on the server page and passed to the table as `initialQuery`; filtering is client-side with
`matchesItemSearch` (every word must appear in name or code, case-insensitive; a "-" placeholder code is ignored). The
table writes `q`/`group` back with `history.replaceState` (no refetch). Reuse `ItemSearchBox` + `matchesItemSearch`
for any new item list.

**Item groups** (`lib/item-groups.ts` = tree helpers + messages, client-safe; actions in
`dashboard/components/item-group-actions.ts`; page `…/groups` for ADMIN and INVENTORY_MANAGER
via `ItemGroupsPage` → `ItemGroupsClient`; `GroupSelect.tsx` = tree-aware picker):
- `ItemGroup` (name, `parentId` self-relation, `sortOrder`) + nullable `Inventory.groupId`.
  Both foreign keys are `onDelete: Restrict`: a group with items or subgroups can't be
  deleted, so nothing is ever orphaned (the action checks first; the DB is the backstop).
  `Inventory.category` stays as free text; it is **not** linked to groups.
- Sibling names are unique ignoring case, enforced by a hand-written expression index
  `ItemGroup_parent_name_key` on `(COALESCE(parentId,0), lower(name))` plus a check that a
  group isn't its own parent. Prisma can't model either, so they exist only in the migration
  SQL (another reason never to run `migrate dev`/`diff` here).
- The DB holds a flat list; the tree, "Electrical › Cables" paths, descendants and counts are
  derived in `lib/item-groups.ts` (cycle-safe). `updateItemGroup` renames and/or moves in one
  Serializable transaction and refuses moving a group under itself or its own descendants.
  A moved group goes last among its new siblings; `reorderItemGroup` swaps and renumbers.
- Items: `groupId` is optional in `inventoryItemFields`. The edit dialog / `updateInventoryItem`
  only change the group when the form sent the `groupId` field (blank = ungroup), like
  `minQuantity`. `moveItemsToGroup` (≤500 ids) backs the bulk bar on All Items, which asks `askConfirm` first ("select all" picks every item, and a move has no undo).
- All Items filters client-side (all items are loaded anyway): a group includes its
  subgroups; `?group=<id>` / `?group=none` set the initial filter (the tree page links there).

**Admin corrections of warehouse records** (`lib/warehouse-edit.ts` = shared Zod rules, messages, date helpers;
actions in `dashboard/components/warehouse-edit-actions.ts`; UI `RestockEditButtons.tsx` (Restock Costs rows),
`DeliveryEditButtons.tsx` (PO deliveries); PO-after-delivery edit is `updateAfterDelivery` in `purchase-order-actions.ts`):
- **ADMIN only** (`requireRole(["ADMIN"])`); the inventory manager records restocks/deliveries and edits drafts/ordered
  orders but can't change them afterwards. Restock Costs shows Edit/Void only to `role === "admin"`.
- A restock = an `ADD` `InventoryTransaction` whose notes aren't the opening-stock/old-edit notes. It is **corrected in
  place** (so Restock Costs, PO totals and history show the new numbers): `editedAt/editedByName`, the first quantity
  recorded in `originalQuantity`, free-text `supplierName` (non-PO restocks; PO deliveries use the PO's supplier),
  date = `createdAt` moved to the chosen Dubai day keeping the time of day. Every old → new value goes to the activity
  log (`RESTOCK_EDIT`, `PO_DELIVERY_EDIT`). No `ADJUST` row is written for these.
- **Void** (`voidedAt/voidedByName/voidReason`): the row stays but is excluded from Restock Costs, Excel and PO received
  cost (listed in a "Voided restocks" card); its stock is taken back. Every report/query of restocks must filter
  `voidedAt: null`.
- Stock moves by the difference inside one interactive transaction: the row is claimed with a conditional `updateMany`
  (`id`, not voided, quantity = what the admin saw → "changed meanwhile" otherwise), then `moveStock` does a conditional
  `updateMany` (`quantity >= take`) and refuses with a "would make the stock negative" message. `checkLowStock` runs after.
- **PO deliveries**: one delivery = the ADD rows of one PO sharing the same `billPath`. `updatePurchaseOrderDelivery`
  locks the PO row, edits all lines (date/note/bill apply to the whole delivery; quantity 0 voids a line), updates
  `PurchaseOrderItem.quantityReceived` by the same deltas (never above the ordered quantity) and re-derives the status with
  `derivePoStatus` (nothing left → Ordered, or Cancelled for a Closed order; a Closed order stays Closed; else Partly
  received / Received). `voidPurchaseOrderDelivery` voids all lines. A restock that is a PO delivery is edited on the PO page
  (the Restock Costs row links there).
- **Bills**: a replaced bill is uploaded first and the old file deleted only after the save and only if no row refers to it any
  more (voided rows keep theirs). A plain restock that shares its bill with other live plain restocks (one invoice, see "Restock several items";
  `sharedInvoiceWhere` in `warehouse-edit-actions.ts`) gets the new file on ALL of them, from `replaceRestockBill` and from the Edit dialog's file
  (claimed with a conditional `updateMany` on the old `billPath`; both dialogs say so). Voiding one line never deletes a file. Besides the Edit dialogs, `replaceRestockBill` (admin; UI `ReplaceBillButton.tsx`, "Replace bill" /
  "Attach bill") changes ONLY the bill: scope `restock` (a plain restock, button on Restock Costs) or `delivery` (button per delivery on the
  PO page; every live line sharing the anchor's `billPath`, or with no bill the same `createdAt`). It locks the PO row (`FOR UPDATE`), claims
  the rows with a conditional `updateMany` on the `billPath` it read (a save meanwhile gives "changed meanwhile"), sets `editedAt` /
  `editedByName` and logs `RESTOCK_BILL_REPLACE` / `PO_DELIVERY_BILL_REPLACE` with the old and new path. Purchase returns and the order's
  status don't block it (no quantity moves). There is deliberately no "remove bill without a replacement".
- **PO edit after delivery** (`updatePurchaseOrder` → `updateAfterDelivery`, admin only, statuses Partly received / Received /
  Closed / Cancelled): supplier, expected date, notes, prices always; quantities not below what was received; no removing items
  with deliveries; new items only while the order is not Closed/Cancelled; status re-derived (e.g. Received → Partly received).

**Request groups and date filter** (`lib/inventory-request-groups.ts`, `lib/inventory-request-schema.ts`,
`lib/request-date-range.ts`; UI `RequestInventoryForm.tsx`, `RequestGroupCard.tsx`, `RequestDateFilter.tsx`,
`RequestFilterClient.tsx`, employee page `employee/inventory/page.tsx`):
- One submission may hold several items for the same building/flat. **Every item is still its own
  `InventoryRequest` row**, carrying its own copy of `buildingName`/`location`/`technicianName`/`reason`/`notes`;
  rows submitted together share a nullable `groupId` → `InventoryRequestGroup` (id, employeeId, createdAt only;
  `onDelete: SetNull`). So approval, stock movement, the usage report and old requests are unchanged. One line =
  a plain request with no group; a group exists only for 2+ lines (max 30). The same item can't be on two lines.
- `createInventoryRequestBatch` (EMPLOYEE) validates the building, items and unit step (`isValidQtyForUnit`), then creates group + lines in one
  transaction. One `INVENTORY_REQUEST_CREATE` log per line. **There is no stock limit on a request** (owner's decision 2026-12-17): a line may
  ask for more than is in stock, and `getAvailableInventoryItems` lists every item, also those with 0 stock. Such a line simply stays PENDING
  and is approved **whole** after a restock (no partial hand-over, no schema change). `requestShortfall(requested, inStock)`
  (`lib/inventory-requests.ts`) is the one helper for "short by": the form's amber note, the approver cards (`RequestApprovalCard`: red note and
  Approve disabled; `RequestGroupCard`: per line "In stock X, short by Y", line Approve disabled, banner when any pending line is short) and the
  technician's "Waiting for stock" note use it. Only approval checks stock, atomically as before (conditional `updateMany` + `QTY_EPSILON`;
  `approveInventoryRequest` refuses with the item, stock and requested quantity; "Approve all" / "Approve remaining" refuse the whole group while any
  line is short, and the covered lines can be approved one by one). The "new inventory request" notification adds "(N above current stock)".
  The disabled buttons follow the data the page loaded; after a restock reload the page (a stale page is still refused by the server).
- Group status is **derived**, never stored (`entryStatus`): any line PENDING → PENDING; else all approved → APPROVED,
  all rejected → REJECTED, mixed → PARTIAL ("Partly approved"). `buildRequestEntries(rows)` turns the flat row list
  into entries (group or single); lists, counts and the technician's view all go through it.
- Approvers: `approveLineInTx` (claim PENDING → conditional stock `updateMany` → REQUEST transaction → upsert
  `EmployeeInventory`) is shared. `approveInventoryRequest(lineId)` = one line (single request or one line of a group).
  `approveInventoryRequestGroup(groupId)` = **all-or-nothing** over the still-pending lines in ONE transaction: if any
  line is short (`InsufficientStockError`) or was decided meanwhile, nothing changes and the message names the short
  items. `rejectInventoryRequestGroup` rejects all pending lines (same reason appended to each line's notes).
  Per-line `INVENTORY_REQUEST_APPROVE/REJECT` logs plus one `INVENTORY_REQUEST_GROUP_APPROVE/REJECT` log;
  `checkLowStock` runs for every approved item. Two approvers racing: exactly one wins.
- **Movement ↔ request link** (`InventoryTransaction.requestId`, nullable FK to `InventoryRequest`, `onDelete: SetNull`, indexed; relation names
  `InventoryTransaction.request` / `InventoryRequest.movements`): `approveLineInTx` and `approveGroupInTx` (incl. its `createMany`) set it to the **line's** request id,
  so a group's stock-outs each point at their own line (the group is reached through the line's `groupId`). Only `REQUEST` rows get it, and only approvals made
  after the column existed (2026-12-07); every older row is NULL and is **never matched or guessed**: display code must treat NULL as "no link", not as an error.
  Nothing else moves stock because of a request (complaint usage only decrements `EmployeeInventory` and writes no transaction; rejections move nothing), so these
  two writers are the only ones. Reading it: `TXN_REQUEST_SELECT` + `toTxnRequestLink` + `requestRefText` / `requestDetailText` / `parseRequestFilter`
  (`lib/inventory-transactions.ts`, client-safe) → `TxnRequestLinkBlock` on the item history (`InventoryItemCard`, rows have `id="txn-<id>"` so
  "Item history" links can land on them) and on `InventoryTransactionsPage` (`role` prop: `"admin"` | `"inventory_manager"`; `?request=<id>` filter, also in the
  export via `buildTransactionsTable({ request })` and the "Request" column). From the request side, `REQUEST_LINE_INCLUDE` loads `movements`, and
  `RequestMovements` prints them on `RequestApprovalCard` / `RequestGroupCard` (approved lines only). Role-correct links come from `lib/inventory-paths.ts`
  (`inventoryRequestLink`, `inventoryItemPath`, `inventoryTransactionsPath`). `?request=<id>` on the requests pages calls `getInventoryRequestFocus` (the line, or all
  lines of its group, independent of the list cap) and `RequestFilterClient` renders just that request with a "Show all requests" link. The technician's own request
  page is unchanged (the warehouse pages are not open to them). The Requests PDF/Excel are unchanged.
- Date filter: `?range=today|yesterday|week|month|custom&from=YYYY-MM-DD&to=YYYY-MM-DD` (Dubai calendar days; week =
  Monday-Sunday; custom with only one date = that single day; invalid → all time). Applied to the **request's
  submission time** (earliest line). Approver lists filter client-side (all rows are loaded) via
  `useRequestDateRange`; the technician page filters on the server from `searchParams`. The summary counts
  **requests** (a group counts once) per status and shows "Items in these requests" (lines) when different.
  The Usage by Building report is unaffected: it reads APPROVED rows individually, and each row keeps its building.

**Technician returns** (`lib/inventory-return.ts` = statuses, Zod schemas, messages, client-safe; server actions in
`dashboard/components/inventory-return-actions.ts`; UI `ReturnForm.tsx` (one form for both modes), `ReturnCard.tsx`,
`ReturnsClient.tsx`, `ReturnsPage.tsx`; pages `admin/inventory/returns[/new]`, `inventory_manager/returns[/new]`,
`employee/returns[/new]`; sidebar badge `lib/inventory-return-count.ts`):
- `InventoryReturn` (technician `employeeId`, `status` PENDING | RECEIVED | REJECTED | CANCELLED, `reason`, `recordedById` when
  recorded at the counter, `decidedById/decidedAt/decisionNote`) + `InventoryReturnItem` (`quantity` handed back,
  `quantityReceived` set on confirmation; unique per return + item). Status is stored. Ledger rows are `InventoryTransaction`
  of type `RETURN` with `returnId`, `employeeId` = the technician, `recordedByName` = who received it, `quantity` = what the
  warehouse **accepted** (lines with nothing accepted write no transaction), notes state accepted vs handed back.
- **Pending returns don't reserve stock** (reserving would block usage on complaints and need release logic). Creating
  checks `held − quantity in the technician's other pending returns` as early feedback only; **confirming is the authority**.
- `confirmInventoryReturn` (ADMIN / INVENTORY_MANAGER): one interactive transaction (`maxWait 5000, timeout 15000`): load, validate
  accepted quantities (0..handed back, whole for PIECES, at least one > 0), claim PENDING→RECEIVED with a conditional
  `updateMany` (two approvers racing: one wins), then `moveReturnStock`: conditional `updateMany` on `EmployeeInventory`
  (`quantity >= accepted − QTY_EPSILON`, decrement only the **accepted quantity**); any short item throws and rolls back the
  whole return (nothing changes, the message names the item); then `Inventory.quantity` += the same accepted quantity,
  `quantityReceived` per item, one `RETURN` transaction per item that moved. Afterwards `logActivity` (`INVENTORY_RETURN_CONFIRM`), `checkLowStock` for the items
  that came back, notify the technician (how much was accepted, and that the rest stays in their stock). **The not-accepted
  remainder stays in the technician's `EmployeeInventory`**; nothing is written off, and the transaction note says so.
- `rejectInventoryReturn` (reason kept, nothing moves, technician notified), `cancelInventoryReturn` (EMPLOYEE, own PENDING only),
  `recordDirectInventoryReturn` (approvers; creates the return already RECEIVED, in full, same stock rules and refusals).
  Technician-side actions use `requireRole(["EMPLOYEE"])` and always act on the logged-in user.
- Notifications: type `INVENTORY_RETURN`, "Item return from <technician>" to ADMIN + INVENTORY_MANAGER (link via
  `returnsPathForRole`); the technician gets "Your return was received / rejected".
- **Deleting an item** is refused while it is in a PENDING return (the cascade would drop the line); finished returns are history and go with it.
- Lists: `getInventoryReturnList(cap)` / `getInventoryRequestList(cap)` load the newest 2,000 + every pending one (+ the rest of any multi-item request that was cut) and
  the true total, so the pages show a "Showing the newest N of M" notice; warehouse `ReturnsClient` filters client-side by the shared date range (`RequestDateFilter` takes optional `labels`) and status
  tabs; the technician's `employee/returns` filters on the server. Reports: Restock Costs only reads `ADD`; Usage by Building reads
  requests, so a return does **not** reduce a building's usage figures.

**Purchase returns** (goods received on a PO and sent back to the supplier; the client's "cancel a received PO"; `lib/purchase-returns.ts` =
messages, Zod rules, value maths, client-safe; actions in `dashboard/components/purchase-return-actions.ts`; UI `PurchaseReturnButtons.tsx`
(Return-to-supplier dialog + admin Void), list `PurchaseReturnsPage.tsx`, PO page `PurchaseOrderDetail.tsx`; pages `…/purchase-returns` for ADMIN and
INVENTORY_MANAGER, "Purchase Returns" in both sidebars):
- Data: `PurchaseReturn` (PO, `returnDate` Dubai "YYYY-MM-DD" not in the future, required `reason`, optional `creditNotePath` in the private
  `inventory-bills` bucket, `recordedByName`, `voidedAt/By/Reason`; number shown as `PRT-00012`) + `PurchaseReturnItem` per **delivery row** (the ADD
  transaction it comes from: `sourceTransactionId`, item snapshot, `quantity`, `cost` = VAT-inclusive value credited, `vatRate`/`vatAmount`).
  Each line also writes an `InventoryTransaction` of the new type `PURCHASE_RETURN` (positive quantity and value, `purchaseReturnId`,
  `purchaseOrderId`) so the item history shows it (Transactions has a "Supplier return" filter). `PurchaseOrderItem.quantityReturned` = sum of live
  returns on the line, kept in step in the same transaction. Returns are **not editable**, only voided (admin).
- `createPurchaseReturn` (ADMIN / INVENTORY_MANAGER; FormData `purchaseOrderId`, `lines` JSON `[{transactionId, quantity}]`, `returnDate`, `reason`,
  optional `creditNote` file, same limits as bills): one interactive transaction (`maxWait 5000, timeout 15000`) that first locks the order row with a
  conditional `updateMany` on status (the same lock receiving / delivery corrections / PO edits use, so they serialize), re-reads the delivery rows
  (live ADD rows of this order), refuses more than `delivered − already returned` (live returns only), whole numbers unless the item's unit allows decimals (`isValidQtyForUnit` with the item row), a date before the
  delivery, then a conditional `inventory.updateMany` (`quantity >= q − QTY_EPSILON`) per line, short stock rolls the whole return back and names the item.
  Three concurrent returns of the same line: one wins. Afterwards `logActivity` (`PURCHASE_RETURN_CREATE`) and `checkLowStock`.
- **Value is never taken from the browser**: `allocateReturn` shares the delivery row's *remaining* VAT-inclusive cost by the remaining quantity (BigInt
  half-up, whole fils), VAT = `computeVat(gross, "INCL", the delivery's own rate)`; the return that takes everything left of a row takes exactly the
  remaining cost and VAT, so returning a delivery in pieces (or at once) cancels it to the fils (brute-forced for ~4000 random deliveries/splits). A
  delivery recorded before VAT existed (null VAT) gives a return with no breakdown (only a total), like the Restock Costs rows.
- **Whole-delivery return** = the dialog's "Return the whole delivery" button, which just fills every line of that delivery with its remaining quantity
  (it still needs the stock to be there; otherwise the line is flagged and the server refuses).
- **PO status is not changed** by returns (it was received; the supplier still owes only ordered − received): the PO page shows a "Partly returned" /
  "Fully returned" badge (`returnState`) and a Returned column. A replacement delivery therefore needs a new order or a restock.
- **Deliveries with live returns can't be edited or voided** (`loadGroup` in `warehouse-edit-actions.ts` refuses; void the returns first), so a return
  can never point at a changed row.
- `voidPurchaseReturn` (ADMIN only): locks the order, claims the return (`voidedAt` null → set), puts the stock back (`increment`; skipped if the item was
  deleted), lowers `quantityReturned`, voids the ledger rows, `logActivity` (`PURCHASE_RETURN_VOID`), `checkLowStock` (a low-stock alert resolves).
- **Restock Costs / Excel**: returns are **negative rows** in the same table (quantity, Net, VAT, Total all negative, marked "Return PRT-…", credit
  note shown as the bill, no Edit/Void), so every period total, month total and the Excel total are **net of returns**; the summary card says
  "Purchases X − returns Y". Voided returns drop out. Return rows sit at the return date (the ledger row's `createdAt` = that Dubai day, same time of
  day, never later than now). The Excel has a "Type" column and a note line with the amount deducted. The PO PDF shows "Returned to supplier: x of y
  received" under a line that has returns.
- List page: date range (`?from&to`, filters on `returnDate`), count and Credited / Net / VAT cards (voided ones are listed, marked, and excluded).
### List downloads (PDF / Excel)

One shared path for "this list as a file" (`Download PDF` / `Download Excel` next to a list's filters):

- `lib/table-export.ts`: the shared helper (server only). A list is described as an `ExportTable` (title, filter lines,
  columns with weight / align / `money`, rows of plain values); `tableToXlsxBase64` and `tableToPdfBase64` render it. Excel: title,
  filter lines, generated-at (Dubai), frozen header, autofilter, real numbers for money columns (`#,##0.00`), Arabic as is. PDF
  (pdf-lib, Helvetica): wrapped cells (max 4 lines, then "..."), header row repeated on every page, "Page x of y", landscape for wide
  tables. Helvetica cannot draw Arabic: each run of undrawable characters becomes one "?" and the PDF footer says so; the Excel file
  has the full text. Add a list by writing one builder in `lib/inventory-export-tables.ts` + one `kind` in `lib/inventory-export.ts`. An `ExportTable` may carry extra `sections` (heading + columns + rows): drawn under the main table in the PDF and as their own worksheets in Excel (used by the technician report's materials summary).
- `lib/inventory-export.ts` (client-safe). Zod schema of the request (`kind` + page filters + `format`), messages, caps.
  `lib/inventory-export-tables.ts`; one builder per list: filters → `ExportTable`. Pages that filter in the browser (All Items search /
  group, Requests / Returns status tab + date range) are filtered again on the server with the **same** helpers (`matchesItemSearch`,
  `descendantIds`, `resolveRange`/`isInRange`, `buildRequestEntries`), so the file holds every matching row, not just the visible page.
- `exportInventoryList(input)` in `dashboard/components/inventory-export-actions.ts`, `requireRole(["ADMIN","INVENTORY_MANAGER"])`, Zod
  parse (dates must be real calendar days), builder, then file. Returns the existing `PdfResult` (base64 + mime) that
  `DownloadPdfButton` downloads. `InventoryExportButtons` is the two-button client component; give it the page's current filters.
- Lists that were capped (requests / returns: newest lines; purchase orders; purchase returns; Restock Costs) read at most what the chosen file can hold and
  put "Showing the newest N of M …" in the file's header lines; their totals are aggregates over everything.
- Limits: Excel ≤ 20,000 rows, PDF ≤ 5,000 rows (a 5,000-row PDF takes ~15 s to build and is ~1.2 MB); over the limit the user gets a
  message ("use Excel / narrow the filters"). Nothing is streamed; the file comes back in the action response (Vercel's 4.5 MB limit is
  far above these sizes).
- Covered: All Items, Low Stock (low tab), Transactions (type filter, incl. Return and Supplier return), Requests, Returns, Purchase Orders
  (status + supplier), Purchase Returns (return-date range; one row per returned line, voided ones marked and left out of the totals),
  Restock Costs PDF (its Excel is the older `exportRestockCostsXlsx`; the PDF has a Type column, return rows are negative like on the page).
  Transaction type names/signs for the page, the item history and the exports come from `lib/inventory-transactions.ts`
  (`TYPE_FILTERS`, `typeLabel`, `signedQtyText`). Usage report already had both. Not covered: Suppliers, "Set minimums" tab, item groups.

## HR

Models: `EmployeeProfile` (1:1 User), `AttendanceRecord`, `EmployeeDocument`,
`AirlineTicket`, `Penalty`, `Bonus`, `EmployeeAllowance`, `PassportHandover`, `LeaveRequest`,
`LeaveSalaryPayment`, `JointLetter`, `ActivityLog`. Staff for HR purposes = `HR_STAFF_ROLES`
(EMPLOYEE, INVENTORY_MANAGER, HR_MANAGER) in `lib/hr-roles.ts`. Account
create/delete/credential edits stay admin-only.

- **Dates/months are Dubai-local strings** (`"YYYY-MM-DD"`, `"YYYY-MM"`) via
  `lib/hr-dates.ts` (`todayYmdDubai`); never `toISOString().slice`.
- **Employee profile** = route-segment tabs under `admin/employees/[slug]/`
  (`layout.tsx` + `ProfileTabs.tsx`; there is no Radix Tabs component): Overview,
  HR, Documents, Attendance, Tickets, Penalties, Handovers, Payslips, Leave,
  Leave Salary, Allowances, Activity, Letters. HR_MANAGER has the same tabs under `hr_manager/employees/`.
- **Payroll** (`lib/hr-payroll.ts`, sums in whole fils): payslip = basic + allowances (general lump + itemised ones covering the month)
  + bonuses/incentives/overtime(month) − SALARY_DEDUCTION penalties(effectiveMonth); TICKET_REMOVAL is
  informational. Leave salary = override ?? basic × completed years −
  LEAVE_SALARY_DEDUCTION penalties. Salary Summary (`lib/hr-salary-summary.ts`) is
  computed on demand (no month-end close, client declined).
- **Allowances and monthly payments** (Allowances tab; `lib/hr-allowances.ts` client-safe types/validation/overlap/log text,
  `lib/hr-allowances-server.ts` reads, actions in `admin/employees/[slug]/allowances/actions.ts`; hr_manager re-exports the page). Two kinds of money
  sit on top of basic: **recurring allowances** = `EmployeeAllowance` rows (`type` HOUSING / TRANSPORTATION / PHONE / OTHER with `customName`, `amount`,
  `details`, `effectiveFrom` "YYYY-MM", optional `endMonth`; `allowanceAppliesInMonth` decides if a payslip month includes it, so adding or ending one
  never changes other months; the same type/name may not overlap in months; DB CHECK on amount/month format/name) and **monthly payments** = the
  existing `Bonus` table with `kind` BONUS / INCENTIVE / OVERTIME (one month each, `note` = details; the old Bonuses card on Penalties & Bonuses still
  lists/adds BONUS only). The older lump sum `EmployeeProfile.allowances` was **not** migrated or rewritten: `computePayslip` takes it as `allowances`
  ("General allowance (not itemised)", counted every month, editable in the HR Profile tab) next to `allowanceItems`; with no itemised rows the payslip is
  exactly as before. Amounts: ≤ 2 decimals refused not rounded. Payslip, Salary Summary (`allowances` = total, plus `housing`, `transportation`,
  `phone`, `otherAllowances` = itemised OTHER + general, `bonuses`, `incentives`, `overtime`), the clearance PDF and the Excel all read the same maths.
  Log actions `ALLOWANCE_*` / `PAYMENT_*` with old → new. `saveEmployeeAllowance` does the overlap check and the write in one transaction under `pg_advisory_xact_lock(hashtext('employee-allowance'), userId)` (a unique index cannot express "no overlapping months"), so two simultaneous saves cannot both pass.
- **Airline tickets** (`AirlineTicket`, Tickets tab): `year` + `destination` + `value` + notes, plus the **entitlement period** `periodStartYear`/
  `periodEndYear` shown "2026-2027" (`lib/hr-ticket-period.ts`: format, default end = start + 1, `validateTicketPeriod`: whole years, 2000-2100,
  end ≥ start, ≤ 5 years apart). The pair is required whenever a ticket is saved; pre-existing rows keep NULL/NULL and render "-" (never backfilled).
  A DB CHECK mirrors the rules.
- **Leave salary records** (`LeaveSalaryPayment`; `lib/hr-leave-salary.ts` client-safe maths/validation,
  `lib/hr-leave-salary-server.ts` reads, actions in `admin/employees/[slug]/leave-salary/actions.ts`, tab component beside it, HR-wide page
  `admin/hr/leave-salary` + `hr_manager/leave-salary`, exports `exportLeaveSalaryXlsx/Pdf` in `hrReportActions.ts` + `buildLeaveSalaryWorkbook`).
  One row per employee per `entitlementYear` (unique); **every payment is its own row** in `LeaveSalaryInstalment` (migration `20261208060000_add_leave_salary_instalments`:
  `paymentId` FK cascade, `amount` > 0 ≤ 2 decimals, `paidOn` Dubai "YYYY-MM-DD", `note`, `createdById` + `createdByName` snapshot). "Paid so far", the status and the
  Salary Summary's "Leave salary paid" (sum of instalments whose `paidOn` is in the month) are derived from the instalments, so a later payment never changes an earlier
  month and a backdated one only moves its own month. `LeaveSalaryPayment.paidAmount` / `paymentDate` are kept (never dropped) as a **cache** = sum / latest date of the instalments,
  rewritten in the same transaction as every instalment change (`syncPaidCache`) so their DB CHECK still holds; nothing should read them as the truth (`getLeaveSalaryRows` derives
  paid from the instalments). Actions: `addLeaveSalaryInstalment(id, amount, paidOn, note)` ("mark as paid" = the whole rest; ≤ what is still unpaid, any real date not in the future),
  `deleteLeaveSalaryInstalment` (a mistaken payment; logged `LEAVE_SALARY_PAYMENT_DELETE`), `saveLeaveSalaryPayment` (create may carry a first payment = first instalment; an edit never
  touches payments). Every change to one record runs under `pg_advisory_xact_lock(hashtext('leave-salary'), id)`. An edit form carries the row's `updatedAt` and is **refused if the row changed
  since it was opened** (also when a payment was added/removed); lowering the amount below what is paid is refused. Each change is in the activity log as old → new. Formula (UAE: leave pay on the **basic** wage only,
  month = 30 days): daily rate = `EmployeeProfile.basicSalary` ÷ 30; suggested amount = basic ÷ 30 × days, in whole fils, half-up; the
  amount is HR-typed and editable, `basicSalary` is snapshotted on the row. Days go in steps of 0.5. `arrearsDays/arrearsAmount` = leave
  salary owed from earlier years and settled with this row (enter it here **or** as its own older-year row, not both); total due = amount +
  arrears; **status is derived** (`leaveSalaryStatusOf`: paid 0 = ACCRUED, < due = PARTLY_PAID, ≥ due = PAID), so list filters by status run in
  JS. `paymentDate` is required exactly when `paidAmount` > 0, a real Dubai date and never in the future; paid ≤ due; amounts ≤ 2 decimals
  (refused, not rounded); the DB has a matching CHECK. All writes: `requireHrAccess()`, Zod, optimistic `updatedAt` guard, `logActivity`
  (`LEAVE_SALARY_CREATE/UPDATE/PAID/DELETE`); delete only while nothing is paid. The Salary Summary has a "Leave salary paid" column
  (instalments dated in that month) that is **not** part of gross/net. The **clearance PDF** has a separate "Leave Salary - HR records" section (per year due / paid / unpaid + totals);
  the older "automatic accrual" section is labelled as an estimate and is not reduced by the records; the PDF paginates (a heading is never left alone at a page foot; page numbers). The older automatic accrual on the HR Profile tab
  (`computeLeaveSalary`) is independent of these records.
- **Technician activity report** (`admin/hr/technician-report` + `hr_manager/technician-report`, one shared `TechnicianReportView`; sidebar "Technician Report" in both HR
  nav lists; read-only, no model of its own). Files: `lib/technician-report.ts` (client-safe: periods, Zod input `reportInputSchema`, visit classification, merge maths, report types),
  `lib/technician-report-server.ts` (queries + pure `assembleDetailedReport` / `assembleYearReport`, `compileTechnicianReport`), `lib/technician-report-files.ts` (report → `ExportTable`
  → PDF / Excel via `lib/table-export.ts`), actions `exportTechnicianReportPdf/Xlsx(input)` (`requireHrAccess` first, then Zod; refusals are fixed English messages with Arabic in
  `MESSAGES_AR`). The page is driven by the URL (`?tech=&mode=&date|month|from+to|year=`) so a report is a link. **Definitions** (all Dubai days; the server is UTC):
  - *Worked in the period* = the technician has a `WorkTimes` row whose **start** falls on a Dubai day in the period. A visit belongs entirely to the day it started on; a job (complaint)
    counts once per period. Complaints are **not** read from `assignedToId` (nobody uses it: 0 assigned in production), only from visits.
  - *Visit kinds* (`classifyVisit`): counted = ended, end ≥ start, lasted ≤ 12 h (`MAX_COUNTED_VISIT_HOURS`); open = never ended; long = ended > 12 h after start (or before it).
    Open and long visits are still visits and the job still counts, but they add **no hours**; the report always states how many there were.
  - *Hours* = counted visits of the technician merged where they overlap (`mergeCountedVisits`), each merged block attributed to the day/month of its first visit, rounded to whole
    minutes. A job row shows its own counted time, so rows can sum to slightly more than the total (overlapping visits of different jobs are counted once in the total). In a year
    report overlapping visits are merged across the WHOLE year first and each merged block goes to the month its first visit started in, so the months add up to the year total (merging per month double-counted overlaps that straddle midnight at a month end); **jobs** in the year total are distinct, so a job worked in two months is in both month rows and once in the total.
  - *Job status* is the current computed one (latest `WorkTimes` by date/id has an end → Completed, else In Progress), the same rule as the complaint lists.
  - *Materials* = `ComplaintInventoryUsage` rows of this technician on the listed jobs **logged** (`createdAt`) inside the period, with `formatQty` + unit; *notes* = this technician's
    `ComplaintResponse` rows on the listed jobs created inside the period (trimmed to 300 chars, joined with " | "). Responses/materials on a job the technician never visited are not listed.
  - *Attendance* (`attendanceFigures`): present = PRESENT or LATE entries (late shown separately), absent = ABSENT entries, leave = approved leave days **without** an attendance entry
    (an entry wins, as on the attendance sheet), no entry = days up to today with neither. Calendar days include Fridays; there is no working-day calendar. Year: days present, leave days,
    penalties (count + AED; ticket removals have no amount) and bonuses (BONUS + INCENTIVE + OVERTIME, AED, by payslip month) per month, money summed in whole fils.
  - *Job title*: `EmployeeProfile.jobTitle` (nullable, trimmed, ≤ 100 chars, DB CHECK; edited on the HR Profile tab, logged as `HR_JOB_TITLE_UPDATE` old → new, shown in the profile header); the report prints it or "-" (`JOB_TITLE_FALLBACK`).
  - *What real data looked like (2026-12-08)*: a visit is a Start/End tap pair; the median visit lasts about 3 minutes and about 1 in 7 (588 of 4,286) was never ended or ended days later, so "hours" only count visits ended within 12 h and the report states how many were not timed. Attendance entries (few), materials logged on complaints, penalties and bonuses were (almost) empty for technicians, so those columns show zeros/"-" until staff use them.
  - Queries are batched, never per job: visits, then in parallel jobs (with all visits for the status), responses, usages, attendance, leave (7 for a month, 6 for a year, counting the technician lookup).
- **OTHER×3 rule:** every 3rd "Other" early leave in a month auto-creates a
  penalty of `round2(basic/30*2)` with `autoKey` `OTHER3-{userId}-{month}-{n}`;
  `syncOtherDeductions` (attendance actions) recomputes and removes extras on edit.
- **Leave** (`lib/hr-leave.ts`, `lib/hr-leave-server.ts`): employee requests at
  `/dashboard/employee/leave`; signature required at ≥2 completed years or unknown
  joining date. Admin/HR approves with their signature, or records leave on the
  employee's behalf. Approved leave shows as "V" on attendance sheets. Overlap
  checks run under `withLeaveLock`.
  **Edit / delete** (added 2026-12-09): ADMIN / HR_MANAGER (`requireHrAccess`) can edit any request from the Leave tab and the Leave Requests list
  (`updateLeave` in `admin/hr/leave/actions.ts`: type, dates (days recounted), reason, HR note, and, for an already decided request, status Approved / Rejected /
  Cancelled) and delete any request (`deleteLeave`, `askConfirm`). Both run under `withLeaveLock`; the edit form sends the row's `updatedAt` and is refused if the row changed
  since (also under the lock, then a conditional `updateMany`). Rules: a waiting request is decided with Approve / Reject (signatures), never through the edit; a decided one cannot go
  back to waiting; the result may not overlap the employee's other waiting / approved leave; moving a request to Approved needs both signatures when it requires them (the admin's can be
  drawn in the edit dialog if none is stored). HR may pick past dates. **Signatures:** they are base64 PNGs in the row (no storage files), so delete removes them. Editing the **type or dates**
  of a request that carries a signature keeps the signature but sets `editedAfterSigningAt/By` + `signedContent` (the first signed version; later edits keep it): the list shows an
  "Edited after signing" notice and the Leave Form PDF prints it, so the form never reads as the employee signing the new dates. Reason / note / status edits do not set it. The employee
  can edit their **own waiting** request (`updateMyLeave`, "Edit request" on `/dashboard/employee/leave`; creation rules re-applied to changed dates, unchanged dates are not
  re-checked); if it needs a signature and the type/dates changed they must sign again, which replaces the old signature and clears the mark. Employees still cannot delete (Cancel
  request = status CANCELLED, as before). Activity log: `LEAVE_UPDATE` (old → new for each changed field) and `LEAVE_DELETE` (what was deleted, status, which signatures went).
  **Who reads approved leave** (all live from `LeaveRequest`, status APPROVED, so an edit/delete shows at once): `getApprovedLeaveDays` (attendance sheet, employee attendance tab, attendance
  PDF/Excel) and `approvedLeaveDates` (technician report). The Salary Summary / payslips do **not** read leave requests (leave salary is the separate `LeaveSalaryPayment` records, typed by
  HR), and the Alerts page does not either.
- **Joint letters** = official letters signed by employee + company
  (WARNING/PENALTY/NOTICE, templates in `lib/joint-letters.ts`); signed letters
  can't be deleted.
- **Passport handovers:** employee requests, admin approves, both sign at handover
  and at return.
- Documents/letters upload to bucket `employee-documents`; expiry alerts on the
  Document Alerts page.
- PDFs in `admin/hr/hrReportActions.ts`; Excel workbooks in `lib/xlsx-reports.ts`
  (exceljs, pure builders). `DownloadPdfButton` honours `result.mime`.

## Notifications

In-app only (there is no email/SMS sending). Bell in every role's header
(`NotificationBell`, in the shared `dashboard/components/shell/AppHeader.tsx`) with the unread count and
the latest 8; full list at `/dashboard/<role>/notifications` (`NotificationsPage`).
- **Sending:** `notify()` in `lib/notifications.ts` (server-only, never throws; call
  after the write it describes, like `logActivity`). Pass `roles` and/or `userIds`;
  one `Notification` row is written **per recipient user**, so each user only ever
  reads their own rows (who may see what is decided at send time; a later role change
  doesn't expose old ones). `link` can be a function of the recipient's role, since
  admin and inventory-manager pages live at different paths (`lib/notification-types.ts`
  has `dashboardBasePath` / `inventoryBaseForRole`). Only in-app paths are stored.
- **No repeats:** give a `dedupeKey` (e.g. `LOW_STOCK-12`) and the same key is never
  sent twice to a user; call `resolveNotifications(key)` when the condition ends so it
  can fire again (old rows stay in the list).
- New kinds: add the `type` to `NOTIFICATION_TYPES` (label, colour) and an icon in
  `NotificationParts.tsx`; `type` is plain text, no migration needed.
- **Senders so far:** `LOW_STOCK` (`lib/low-stock.ts`) and `INVENTORY_REQUEST` (end of
  `createInventoryRequestBatch`, after the transaction and activity log: ADMIN + INVENTORY_MANAGER get
  one "New inventory request" per submission, item name for one line, "N items" for several,
  linked via `inventoryRequestsPathForRole`; no dedupe key, so it is never resolved), `EMPLOYEE_INQUIRY` and
  `INQUIRY_REPLY` (see "Employee inquiries").
- Reads: `notification-actions.ts` (any signed-in role, always filtered by the
  caller's own `userId`). The bell polls every 60 s while the tab is visible and
  refreshes on focus and when the page marks things read. Read rows older than 180
  days are pruned whenever new ones are sent.

## Employee inquiries

Client request (2026-12-19): staff can send the office an inquiry or a suggestion. Model `EmployeeInquiry` (migration
`20261219120000_employee_inquiries`): `userId` (sender, cascade), `type` INQUIRY / SUGGESTION, `subject` (max 150), `message` (max 2000),
`status` OPEN (default) / ANSWERED / CLOSED, ONE `reply` (max 2000, editable) with `repliedById` (set null on user delete), a `repliedByName`
snapshot and `repliedAt`. DB CHECKs mirror the length limits. Indexes on `userId`, `status`, `createdAt`.
- **Who:** senders = EMPLOYEE + INVENTORY_MANAGER (`INQUIRY_SENDER_ROLES`), always named (no anonymous option); recipients = ADMIN +
  HR_MANAGER (`INQUIRY_RECIPIENT_ROLES`, i.e. `requireHrAccess`). A sender only ever reads or deletes their own rows.
- **Code:** `lib/inquiries.ts` (client-safe labels, badge colours, limits, the Zod schemas both sides use, `inquiriesPathForRole`, fixed
  messages), `lib/inquiries-server.ts` (the actions' core: `createInquiryAs`, `deleteInquiryAs`, `saveInquiryReplyAs`, each taking an
  already-checked `Actor`, so a script can run them with a real user), `dashboard/components/inquiries/actions.ts` (the `"use server"`
  wrappers: `requireRole(senders)` / `requireHrAccess()` then the core, then `revalidatePath`), and the views beside it.
- **Pages:** senders: "My Inquiries" in the sidebar (technician next to My Passport / My Leave, inventory manager under Employees) at
  `/dashboard/employee/inquiries` and `/dashboard/inventory_manager/inquiries` (cards, newest first, reply under each, anchor
  `#inquiry-<id>`) + `/new` (form page: type, subject, message with counters). Recipients: "Inquiries" (admin under HR, HR manager in
  theirs) at `/dashboard/admin/hr/inquiries` and `/dashboard/hr_manager/inquiries`: plain table (newest 500, LinkRow), GET filters status
  and type, status chips; `/[id]` shows the message and the reply form. Each folder has a `loading.tsx` (`RouteSkeleton` rules added).
- **Reply rules** (`saveInquiryReplyAs`): status and reply are saved together; an empty reply is allowed only while there is none (status-only
  change, e.g. Close without replying); a saved reply can be edited, never removed; ANSWERED needs a reply. The form suggests ANSWERED when a
  first reply is typed on an OPEN message. `repliedBy*` / `repliedAt` change only when the reply text changes. The form sends the row's
  `updatedAt`; the save is a compare-and-set `updateMany` on it, so a second recipient (or a delete) in between is refused with "Someone
  else changed this message...". Saving with nothing changed says so and notifies nobody.
- **Delete:** the sender may delete their own message only while OPEN with no reply (conditional `deleteMany`); its "new message"
  notifications (dedupe key `EMPLOYEE_INQUIRY-<id>`) are deleted with it. Recipients cannot delete.
- **Notifications:** a new message notifies every ADMIN + HR_MANAGER (`EMPLOYEE_INQUIRY`, linked to their `/[id]` page, not the sender); a
  reply, an edited reply or a status change notifies the sender (`INQUIRY_REPLY`, linked to their list at `#inquiry-<id>`).
- **Activity log:** `INQUIRY_CREATE`, `INQUIRY_DELETE`, `INQUIRY_REPLY`, `INQUIRY_REPLY_EDIT`, `INQUIRY_STATUS` (entity `EmployeeInquiry`,
  sender and actor names in `details`).

## Navigation and loading

Why it was slow before 2026-12-09: server code ran in Washington and the database is in Mumbai, so every query cost about 1 s, and the
sidebars were plain `<a href>` links, so every click reloaded the whole app with no feedback. Now:
- **Region:** `vercel.json` `"regions": ["bom1"]` keeps functions next to the database (`ap-south-1`). Keep them together if either moves.
- **Menus:** sidebars use `NavLink` (`components/NavLink.tsx`): a `<Link>` with `prefetch={false}` that prefetches on hover / focus / touch, so a
  page view does not prefetch all ~35 sidebar links (each prefetch is a function call on the Hobby plan).
- **Progress bar:** `components/NavigationProgress.tsx` (root layout) shows a top bar and a progress cursor from the click until the URL changes.
  Link clicks are caught automatically; code that navigates must use `useNavRouter()` (`lib/use-nav-router.ts`) instead of `useRouter()` for
  `push` / `replace`. Table rows go through `components/ui/link-row.tsx`, which also dims the clicked row (`[data-row-opening]`).
- **Loading screens:** `loading.tsx` (skeletons, see "Loading states" under UI standard) shows when the CHILD segment of its folder changes, so a section whose sibling
  pages link to each other needs one in the parent folder (e.g. `inventory/item/loading.tsx` for item 5 to item 6). A page that only redirects
  belongs in `next.config.ts` `redirects` (`/dashboard/hr_manager`), not under a loading.tsx (it would become a client redirect after the loading screen).
- **After a save** refresh in place: `startTransition(() => router.refresh())` and keep the button busy while it is pending; never
  `window.location.reload()` (only the language toggle reloads, for the Google Translate cookie).
- **Background reads are GET routes, not server actions.** Next runs server actions through the router queue: one still running when the user clicks
  makes Next render the new page a second time. The bell and the warehouse sidebar badges share `GET /api/dashboard/status` through
  `lib/dashboard-status-client.ts` (driven by `NotificationBell`: on load, after each page change, every 60 s while visible, on focus).
  `SidebarCountBadge` shows the server-rendered count first, then the live one (the sidebar no longer re-renders on each page).
  Data a page needs from the start comes with the server render instead of an action called on mount: the complaints table's emirate
  list (`listEmirates`) and the buildings of the emirate in its URL, the complaints page itself (`getComplaintsPage`), and the technician's own stock on the complaint page (`getEmployeeStock`, `lib/employee-stock-server.ts`,
  refreshed by `router.refresh()` after logging materials).
- **Notifications** open their link first and save "read" in the background; the store shows it read until a request started after the save returns.

## Save feedback (what a click shows)

Every click that saves something answers at once. Two tiers; **when unsure, use tier A.**
- **Tier A, pending state (the default, and required for money, stock, approvals and rejections, signatures, deletes, payroll, leave
  decisions, attendance, restocks, purchase orders, returns, user and role changes).** The button shows a spinner and is disabled from
  the click until the action returns, so it cannot be submitted twice; the screen changes only after the server confirms. On failure the
  translated error toast shows (`lib/notify.ts`) and the form, dialog and typed text stay as they were. Building blocks:
  - `PendingButton` (`components/ui/pending-button.tsx`): shadcn `Button` with `pending` (spinner in front of the label, its own icon
    hidden, `aria-busy`, disabled). Other controls that must not be used meanwhile get `disabled` from the same flag.
  - `usePendingAction()` (`lib/use-pending-action.ts`): `run(task, key?)` marks the action pending, ignores a second call while one runs
    (a ref lock: a plain `disabled` state only takes effect on the next render, so two submits in one frame both got through), and turns
    a thrown error into the "Something went wrong" toast. `pending` disables everything, `is(key)` puts the spinner on the clicked button only.
  - `AsyncAlertDialog` + `AsyncAlertDialogAction` (`components/ui/async-alert-dialog.tsx`): drop-in for `AlertDialog` /
    `AlertDialogAction` on every confirm and delete question. The dialog stays open with a spinner on the confirm button until the server answers
    (Esc, the overlay and Cancel are ignored meanwhile), then closes; a handler returning `false` keeps it open. Do not define the dialog
    as a component inside a component (it would remount on every render and lose its state); call a render function instead.
  - A form that leaves the page on success (`router.push`) must stay pending until the page changes: set `leaving = true` on success and
    skip the `finally` reset (otherwise the button is live again before the navigation and the record can be created twice).
    A save that refreshes in place keeps `router.refresh()` (see Navigation and loading).
  - Existing `isBusy` / `saving` flags stay; they just feed `PendingButton`'s `pending`. Every `try` needs a `catch` that toasts,
    otherwise a failed request only ends up in the console.
- **Tier B, instant with automatic rollback (only low-stakes actions that almost never fail and are easy to undo).** React 19
  `useOptimistic` inside a transition: the screen shows the expected result at once, the guess is dropped when the action settles (so a
  failure puts things back by itself) and a toast says why. Used for: marking a notification read (the page list, `NotificationsClient`),
  the bell's mark-one-read and mark-all-read (a module store, so the override plus a reload in `lib/dashboard-status-client.ts` plays the
  role of `useOptimistic`: `markNotificationReadLocally` / `markAllNotificationsReadLocally`, then the real state is fetched either way),
  and moving an item group up or down (`ItemGroupsClient`: only an order, the server renumbers the siblings). The page's "Mark all as read"
  button stays tier A (its rows are separate components with their own state).
  Never optimistic: anything that moves money or stock, approvals, deletes, signatures, payroll, leave or attendance, user or role changes.

## Cross-cutting conventions

- **Clickable table rows:** a row that leads somewhere is a `LinkRow` (`components/ui/link-row.tsx`;
  `href` null = plain row) with a real `<a>` in the first cell. A click anywhere in the row
  navigates; Ctrl/Cmd/Shift/middle click opens a new tab; clicks on buttons, inputs, links,
  menus and anything with `data-no-row-nav` are left to the control. `DataGrid` rows are
  `LinkRow`s too (its `rowHref` prop), and it wraps the first column's content in the `<a>`.
  Tables with no destination (transactions, minimum stock, buildings, units) stay plain.
- **Text style:** no em or en dashes anywhere (UI, PDF/Excel, docs, comments). Empty values
  show "-". Older stored notes may still contain an em dash: the PO delivery-note parsers
  (`deliveryNote`, `deliveryNoteOf`) accept both it and the new colon.

- **Activity log:** call `logActivity` (`lib/activity-log.ts`, never throws) after
  every successful HR / inventory / complaint write; put name snapshots in
  `details` so entries survive user deletion.
- **Arabic:** the language toggle (`components/LanguageToggle.tsx`) uses the
  Google Translate cookie. On top of that, messages are translated
  deterministically: `lib/messages-ar.ts` (`translateMessage`, exact-match dict +
  regex patterns). Use `toast` / `showAlert` / `askConfirm` from `lib/notify.ts`,
  never raw sonner / `alert` / `confirm`. **Every new user-facing server message
  needs its Arabic added to `MESSAGES_AR`.** Elements whose text depends on the
  language get `translate="no"` (Google Translate rewriting React-managed nodes
  crashes React).
- **Signatures:** `components/SignaturePad.tsx` (responsive); validate server-side
  with `isValidSignature` (`lib/signature-server.ts`) before storing or embedding.
- **PDF text:** Helvetica/WinAnsi only, `toWinAnsi` (`lib/pdf-text.ts`) strips
  non-Latin (keeps, - ·).
- **Optional numeric form fields:** use
  `z.preprocess(v => v === "" ? undefined : v, z.coerce.number().optional())`,
  `z.coerce.number().optional().or(z.literal(""))` turns `""` into 0.
- **Dates on the server:** `lib/dubai-time.ts` (server runs in UTC).

## UI standard

How a dashboard page must look and behave so the app reads as one product. Written on
2026-12-16 from the pattern the newest pages already share (Suppliers, Low Stock,
Item Groups, Purchase Returns, Restock Costs, Buildings, Purchase Orders, Usage by
Building, Document Alerts, Salary Summary). `docs/UI-AUDIT.md` lists every page against
this standard and the fix batches. Every decision was taken on 2026-12-16 and the sweep is done
(Batches 0, T and 1 to 6 merged into master on 2026-12-17); new pages follow this section.

### Page wrapper and header strip

- **Wrapper:** `<div className='p-4 space-y-4'>`, full width. No `max-w-*`, no `mx-auto`
  (the dashboard layout already provides the page area). Do not add your own `min-h-screen`
  or background.
- **Header strip (first child, every list/report/detail-less page):**
  `<div className='p-6 bg-white rounded-sm border-t-4 border-primary'>` with
  - a title row `flex items-center gap-2`: lucide icon `h-6 w-6 text-primary` + `<h1 className='text-3xl font-bold'>`;
  - one line `<p className='text-gray-600 mt-1'>` saying what the page is (links inside it use `underline text-primary`);
  - a main action on the right: add `flex flex-wrap items-center justify-between gap-3` to the strip and put the primary
    `Button` (`className='gap-2'`, icon `h-4 w-4`, text) as the second child. Only ONE primary action lives here; other
    actions (exports, PDFs) go in the filters bar or the card toolbar.
- **Headings:** page title is the only `h1` (`text-3xl font-bold`). Section titles inside a page are `h2`
  `text-lg font-semibold` (optionally with a `h-5 w-5 text-primary` icon). Card-internal titles are `h3 font-semibold`
  (`text-sm` when small). Never use `h2`/`CardTitle text-2xl` as the page title, and never `text-2xl` for a page title.
  `text-2xl font-bold` is for big numbers in stat cards only. The layout header's title (`shell/AppHeader.tsx`) is a `<p>`,
  so the `PageHeader` title really is the page's one `h1`.
- **Toolbar cards:** shadcn `Card` is `flex-col` by default; a toolbar card (filters, buttons in a row) needs
  `flex-row flex-wrap items-center justify-between gap-3`.
- A page must not render anything above the strip (alerts, banners go below it).

- **Shared parts (Batch 0, built):** use these instead of copying the markup.
  - `components/PageHeader.tsx`: `<PageHeader icon={Truck} title='Suppliers' description='...' action={<Button className='gap-2'>...</Button>} />`.
    Props: `icon` (lucide component), `title` (the `h1`), optional `description`, `action` (the ONE primary action, wraps under the
    text on a phone), `meta` (badges or a back link under the description, for detail pages), `className`. Server or client
    component, no width of its own. **Form pages use the same component**: render it first inside the narrow form container
    (`max-w-2xl mx-auto`), so the title is the `h1 text-3xl` strip, not the old `h2 text-2xl`.
  - `components/EmptyState.tsx`: default export `EmptyState` = empty form (1), a standalone card that replaces the table card when
    there is no data at all: `{rows.length === 0 ? <EmptyState icon={Truck} action={<Button/>}>No suppliers yet. Click &ldquo;Add Supplier&rdquo;.</EmptyState> : <Card className='p-0 overflow-hidden'>...</Card>}`
    (`icon` and `action` optional). Named export `EmptyRow` = form (2), the one-row version for "filters match nothing":
    `<EmptyRow colSpan={5}>No items match your filters.</EmptyRow>` inside `TableBody`, so header and filters stay visible.
  - `app/(auth)/dashboard/error.tsx`: the dashboard error boundary (message + "Try again" calling `reset()`, Arabic through
    `translateMessage`). Nothing to import; a page that throws now shows it inside the role layout. Add a nearer `error.tsx` only if a
    section needs its own wording.
  - Loading: every dashboard `loading.tsx` returns a skeleton from `components/skeletons/` (see "Loading states" below).
  Reference ports: Suppliers (`components/SuppliersClient.tsx`) and Buildings (`admin/buildings/BuildingsClient.tsx`).

### Cards, stat tiles and sections

- **Table card:** `<Card className='p-0 overflow-hidden'>` directly around the table (shadcn `Table` already scrolls
  sideways, so no extra `overflow-x-auto` wrapper is needed; existing ones are harmless). No `p-6` around a table.
- **Stat tiles** (totals above a report): `grid gap-3 sm:grid-cols-2 lg:grid-cols-4` (or 5) of `<Card className='p-4'>` with a
  `text-xs text-gray-500` label and a `text-2xl font-bold` value; "-" when there is no figure.
- **Status summary on the complaints lists** is NOT stat tiles: one compact row of colour-coded `Badge` chips (`StatChip` in
  `dashboard/components/data-table.tsx`): Completed green, Pending yellow, Incomplete red, Total secondary, plus the grey
  "Counts reflect current filters" note. Use chips, not big cards, for a short status tally.
- **Content cards** (forms, detail text, lists of items): `<Card className='p-6'>`; a list of small items inside
  uses `p-4` cards with `space-y-3` between them.
- Cards never nest a Card. A section = optional `h2` + one card; spacing between sections is the wrapper's `space-y-4`.

### Filters bar

- One `<Card className='p-4'>` under the strip, containing `flex flex-wrap items-end gap-3`.
- Each field is `space-y-1`: label `text-xs font-medium text-gray-600 block`, control `h-9 rounded-md border border-input bg-white px-3 text-sm`.
- Server-rendered filters are a `<form method='get'>` with native `<select>` / `<input type='date|month'>` and an `Apply` button
  (`Button size='sm'`), so the filter lives in the URL and works without JS. Client-side filters (instant) use the shadcn
  `Input` / `Select` with the same label style. Quick presets are plain links `underline text-primary text-sm`; a
  `ml-auto` block at the end holds the export buttons (`InventoryExportButtons` / `DownloadPdfButton`).
- Pill filters (type chips) are `rounded-full border px-3 py-1 text-sm`, active = `border-primary bg-primary text-primary-foreground`.

### Tables

- **DECIDED (2026-12-16) and DONE (Batch T): one shared grid, `DataGrid`** (`components/ui/data-grid.tsx`: shadcn `Table`
  markup + `@tanstack/react-table` v9 for sort / paging / selection). It replaced react-data-table-component (removed with
  `DataTableRowNav` and `styled-components`) on the four long lists: complaints (16 routes, server-paged), employees (admin + HR
  manager), customers, items (admin `/inventory` + inventory-manager root). **Bounded tables stay plain shadcn `Table`**
  (reports, ledgers, profile tabs, settings lists); use `DataGrid` only for lists the user must sort / page / select.
- **`DataGrid` usage** (for wave 2 and new lists):
  - `columns: GridColumn<T>[]`, defined at module scope or in `useMemo` (a new array each render rebuilds the table):
    `{ id, header, value?(row), cell?(row), sortable?, align?: "right", className?, cellClassName?(row) }`. `value` is what the
    column sorts on (numbers, ISO dates, strings; empty / "-" always last) and shows when there is no `cell`; show a formatted
    date in `cell` and sort on the ISO string in `value`. Client columns with a `value` are sortable by default.
  - `data`, `getRowId` (a stable id, also a module-scope function), `rowHref?(row)` for whole-row links (`LinkRow`; the first
    column, or `linkColumn`, becomes the `<a>`), `emptyMessage` (the standard's empty row, shown under the header so filters stay).
  - Paging: `pageSizeOptions` (default 10, 15, 20, 25, 30), `defaultPageSize`, `defaultSort`. Header click cycles ascending,
    descending, back to the default order.
  - Selection: `selectable`, controlled `selectedIds` / `onSelectedIdsChange` (clear them after a bulk action or a filter change);
    `selectAllScope` `"page"` (default; employees delete) or `"all"` (every row in `data`; items move).
  - URL state: client lists pass `urlSync` (page / size / sort in the URL via `history.replaceState(null, ...)`, no server
    round trip, back button restores them). `mode='server'` + `rowCount`: `data` is one page the server already sorted and
    sliced from the same params (`parseGridParams` in `lib/data-grid-params.ts`); changes navigate with `router.replace`.
    Filters of a page use `useGridUrl().setParams({...}, { navigate })` and reset `page` (see the complaints and items lists).
  - Wrap it in the table card; on a phone the table scrolls sideways inside the card and the footer wraps.
- Background (the app before Batch T): about 35 plain shadcn tables on about 40 routes, plus four react-data-table lists
  (own grey styling, client-only, `DataTableRowNav` for row links, the complaints list shipped every complaint to the browser).
- **Column headers wrap:** `TableHead` (`components/ui/table.tsx`) has no `whitespace-nowrap`, so a multi-word header breaks onto two lines
  (`leading-tight`) and the column is only as wide as its data; body cells stay `whitespace-nowrap`. The `DataGrid` sort button is
  `inline-flex items-center` with a `shrink-0` arrow, so the arrow stays beside the text. Do not re-add `nowrap` to headers.
- **Columns:** numbers and money are `text-right` (header too); the actions column is last, `text-right`, header "Actions".
  Row actions are `Button size='sm' variant='outline'` with an icon `h-3.5 w-3.5` or `h-4 w-4` (not text-only unless one word),
  destructive ones `variant='outline'` with red text, confirm through an `AlertDialog`.
- **Rows that lead somewhere** use `LinkRow` (or the `rowHref` of `DataGrid`) with a real `<a>` in the first cell (see conventions above).
- **Empty cells show "-"** (`<span className='text-gray-400'>-</span>` when it sits next to real values). Money is `AED 1,234.50`
  (two decimals), via the helper of the area (`aed()`), never raw `toFixed` strings in new code.
- **Status** is a `Badge`: green `bg-green-100 text-green-800` (done / active / paid), amber `bg-amber-100 text-amber-800`
  (waiting / low), red `bg-red-100 text-red-700` (late / failed / out), blue `bg-blue-100 text-blue-800` (open / info), grey
  `variant='secondary'` (inactive / draft). Put `hover:bg-<same>` on coloured badges inside rows so they do not flicker.

### Empty, loading and error states

- **DECIDED (2026-12-16): empty state = the recommendation below** ((1) for no data at all, (2) when filters match nothing). Two forms exist. (1) The list is empty at all: a standalone
  `<Card className='p-8 text-center text-gray-500 text-sm'>No suppliers yet. Click &ldquo;Add Supplier&rdquo;.</Card>` in place of the
  table (about 30 uses, including all the HR tabs). (2) A table whose filter matches nothing: one `TableRow` with
  `<TableCell colSpan={n} className='text-center text-muted-foreground py-8'>` (about 11 uses). Recommendation: use (1) when
  the page has no data at all (and say what to click), (2) when filters are active (keep the header and the filters visible).
  First-use screens with a call to action may add a `h-12 w-12 text-gray-300` icon above the sentence (technician stock, requests).
- **Loading:** see "Loading states" below. A folder whose child pages link to each other needs a `loading.tsx` in the parent folder (see
  "Navigation and loading"). Buttons that save show `disabled` + a label like "Saving..." (never leave a button clickable during a request).
- **Error:** no `error.tsx` exists anywhere today, so a failing server query shows Next's blank error page. Standard: one
  `app/(auth)/dashboard/error.tsx` (client component, `Card p-8 text-center`, message + "Try again" calling `reset()`).
  Action failures use `toast.error(result.message)` from `lib/notify.ts` (never an inline banner, never `alert`).
  Forbidden-access uses the existing `NotAuthorized` component.
- Messages: success `toast.success`, failure `toast.error`, destructive confirm `AlertDialog` (or `askConfirm` for a one-liner);
  every string needs its Arabic in `MESSAGES_AR`.

### Loading states

Added 2026-12-17 (perceived speed; no query changed). Two layers, both built from `components/skeletons/`
(shadcn `Skeleton` bars copying the real classes, so the real page replaces them without a jump):

1. **Route level, `loading.tsx`** (the click-to-first-paint screen, shown while the page's auth check and first await resolve):
   - Folder whose pages all look alike: return the variant directly. `ListPageSkeleton` (strip + filters + stat chips or tiles + table),
     `CardListPageSkeleton` (strip + stack of cards: requests, returns, leave, notifications), `DetailPageSkeleton` (record page; `single` =
     the complaint card), `FormPageSkeleton` (narrow centred form), `ToolPageSkeleton` (Reports), `ProfileTabSkeleton` (only the tab area, for
     `employees/[slug]/loading.tsx`, where the profile header and tab bar are already on screen), `ProfilePageSkeleton` (whole profile).
   - Folder with pages of different shapes (each role's root, `employees/`, `hr/`, `inventory/`, `purchase-orders/`, `returns/`): return
     `<RouteSkeleton />` (`components/skeletons/RouteSkeleton.tsx`). It reads `usePathname()` (already the NEW path while the fallback is up)
     and draws the variant of that page from `variantFor`. **A page that is not listed there gets the generic list skeleton**: add a rule
     only when its shape differs. Next shows the NEAREST loading boundary on a dev server but can show the outermost new one after a
     prefetch, so do not rely on a deeper `loading.tsx` to pick the shape: `RouteSkeleton` is right either way.
   - Match the real size: `lines` = lines the strip's description takes on a desktop screen (most are 1), `meta`, `action`, number of
     filter fields, `cols`, `rows`. Check by comparing the strip height and the first card's top with the real page (within a few px;
     the strip is 116 px with a one-line description).
   - Every skeleton page is wrapped in `LoadingStatus` (`role='status'` + sr-only "Loading"). Login keeps its own spinner.
2. **Suspense inside a page, for heavy data** (the strip and filters show at once, the slow part streams in):
   - Keep `withRole` / `requireRole`, `notFound()` and redirects at the top of the page, then render `PageHeader` and anything that needs no
     data (filters built from the URL), then one `<Suspense fallback={...}>` around an async server component that runs the queries
     (`Promise.all` for independent ones) and returns the rest of the page as a fragment (the wrapper's `space-y-4` still applies).
   - **One boundary per page, two at most** when parts are independent (Technician Report: filter card and compiled report). More
     boundaries pop in one after another. A single-query page whose header comes from the same query gains little: leave it.
   - Fallback = the matching piece (`TableSkeleton`, `StatTilesSkeleton`, `StatChipsSkeleton`, `FiltersSkeleton`, `CardSkeleton`) inside
     `LoadingStatus`, or `ReportBodySkeleton` (tiles + table).
   - No `key` on the boundary: a filter or page change keeps the old content on screen (dimmed by `pending`) instead of flashing the skeleton.
   - Done on: complaints lists (`ComplaintsTable.tsx`), All Items (`InventoryTable.tsx`), Restock Costs, Salary Summary, Technician Report,
     Private Earnings, Customers, Attendance Sheet. Left alone on purpose: employee profile (tab pages already use `Promise.all` and are
     covered by `[slug]/loading.tsx`), Notifications and Buildings (one query; the header depends on it or lives in a client component).

### Buttons, icons, dialogs

- Buttons: shadcn `Button`. Primary action = default variant (`gap-2`, icon first). Secondary / row actions = `variant='outline'`
  (`size='sm'` inside tables and filter bars). Icon-only buttons = `variant='ghost' size='icon'` with `aria-label`. Destructive
  confirm button = `bg-red-600 hover:bg-red-700` inside an `AlertDialog`. Do not hand-colour buttons green/red in a page
  (the employees list does; the standard is the default variant for "Create", red only in the confirm dialog).
- Icons: lucide only; `h-6 w-6 text-primary` in the strip, `h-4 w-4` in buttons, `h-3.5 w-3.5` in small buttons.
- Dialogs: `Dialog` for a form (`DialogContent className='sm:max-w-md'`; `sm:max-w-lg` when more than about six fields; `max-w-2xl`
  only for read-only detail). Always `DialogHeader` (title + one-line description), body `space-y-3 py-2`, `DialogFooter`
  with Cancel (outline) then the primary button; Escape and the outside click must not lose typed data silently while saving
  (keep `onOpenChange` ignoring close when `busy`). `AlertDialog` is only for confirm/destructive questions.
  Width overrides are always `sm:max-w-*`, never a bare `max-w-*` (that would cap the phone width too); return-to-supplier is
  `sm:max-w-2xl` because it lists lines.

### Form pages (create / edit / request screens)

- **DECIDED (2026-12-16) and DONE (Batch 3): form width = the recommendation** (narrow centred form-page variant; `PageHeader` renders
  first inside the narrow column, so the title is the `h1 text-3xl` strip; the capped single-column list pages below are full width now).
  A form on a full-width page sits in a `max-w-2xl` div inside its card. The text below is the original analysis. Eight create/request/restock/return/PO forms use a narrow centred column:
  `<form className='max-w-2xl mx-auto space-y-3 p-4'>` (PO form `max-w-4xl`), a header strip with the title as `h2 text-2xl`,
  then one `FormItem className='p-6 bg-white rounded-sm border-l-4 focus-within:border-primary'` card per field. Everything
  else is full width. Recommendation: keep the narrow centred column for forms (a 6-field form stretched over a 27-inch screen
  is harder to use), write it down as the **form-page variant** of this standard, and fix only the title (`h1 text-3xl font-bold`,
  same icon + description as the strip). The alternative is full-width forms with a two-column grid, which means redesigning
  eight forms.
- Same decision applies to the single-column pages that cap their width but are left-aligned (notifications `max-w-3xl`,
  technician My Leave `max-w-2xl`, My Passport `max-w-3xl`, HR Leave Requests `max-w-4xl`, PO detail `max-w-6xl`): recommendation is
  full width (the strip is full width on every other page, so these look broken beside it); keep the cap only inside forms.

### Employee profile (HR) pages

- **DECIDED (2026-12-16) and DONE (Batch 5): profile shell = the recommendation.** `ProfileShell` is now the `p-4 space-y-4` wrapper +
  `PageHeader` (name as the `h1`, job title as the description, username / role badge / dates as `meta`, the admin-only edit dialog
  as the `action`), then the unchanged tab bar. Tab tables are `Card p-0 overflow-hidden`, tab spacing `space-y-4`; HR Profile and
  Payslips are full width; the Overview tab keeps its timeline look. The text below is the original analysis. `ProfileShell` (used by admin and HR manager) is a separate design: `w-full px-4 sm:px-6 lg:px-12
  py-8 space-y-6`, a frosted `bg-white/60 backdrop-blur-md rounded-xl border-primary/20` card, `h1 text-2xl sm:text-3xl font-semibold
  text-primary`, then tab links, then each tab's content. Recommendation: move the shell to the standard wrapper and strip
  (`p-4 space-y-4`, `border-t-4` strip with the name as `h1 text-3xl font-bold`, job title and badges inside it), keep the tab bar, and
  make every tab use the standard card look (`h2 text-lg font-semibold` + `Card p-0 overflow-hidden` tables). The alternative is to
  keep the shell as a deliberate "profile" look and only align the tab contents; that leaves one page family looking different.
  Inside the tabs, today's pattern (`h2 text-lg font-semibold`, `rounded-md border bg-white overflow-x-auto` around tables, `Card p-8
  text-center text-gray-500 text-sm` for empty) is already close; the table wrapper should become the standard table card.

### Complaint detail

- **DECIDED (2026-12-16) and DONE (Batch 1): complaint detail = wrap only.** `PageHeader` "Complaint #id" with the Public / Private
  badge and a back link to the list the viewer came from; `ComplaintCard` inside is unchanged except that it no longer repeats the
  badge. The text below is the original analysis. `ComplaintCard` is one 700-line bespoke card (`bg-gray-100` page, `shadow-md` card,
  `h3 text-xl`, tiny `text-xs` rows, dialogs `max-w-2xl`) with signatures, photos, charges and stock usage. Recommendation: wrap it
  in the standard wrapper + header strip ("Complaint #id", customer name, public/private badge, back link) and leave the inside
  alone; do not restyle the internals in this sweep (high risk, no behaviour gain). The alternative is a full re-layout into
  standard cards (summary card, work log, stock, charge).

### Dates, text, mobile

- **Dates:** server-rendered dates go through `lib/dubai-time.ts` (`dubaiDateString`, `formatDubaiDate`, `formatDubaiDateTime`,
  `formatDubaiLong`); HR calendar strings through `lib/hr-dates.ts`. Never `toLocaleDateString()` without `timeZone`. Two display
  styles exist on purpose: numeric `10/19/2026` in tables, long `19 Oct 2026` in profile headers and notifications; do not invent
  a third.
- **Text:** no em/en dashes (see conventions), `&ldquo; &rdquo;` for quoted button names, "-" for empty.
- **Mobile (375 px):** the wrapper's `p-4` is the only horizontal padding; nothing may force the page wider than the screen. Tables
  scroll inside their own card (shadcn `Table`, and so `DataGrid`, does this itself). Header strip, filters bar and card
  toolbars use `flex-wrap`; stat tiles start at 1 or 2 columns (`grid-cols-2 sm:grid-cols-... `, never a bare `grid-cols-3+`);
  fixed widths use `w-full sm:w-<n>` or `max-w-full`; dialogs are `sm:max-w-*` so they fill the phone. The attendance month grid
  is the one allowed wide table (it scrolls with a sticky first column).
- **No page changes behaviour** when brought to this standard: same data, same actions, same guards, same Arabic strings.

### New-page checklist

Wrapper `p-4 space-y-4` + strip with `h1 text-3xl` + icon + description + one primary action; filters in one `Card p-4`; tables in
`Card p-0 overflow-hidden` with right-aligned numbers and actions; "-" for empty; badge colours from the list above; empty state
text; a loading skeleton (a rule in `RouteSkeleton` if the shape is new, a Suspense boundary if the data is slow); toasts via `lib/notify.ts`; dates via `lib/dubai-time.ts`; Arabic strings; checked at 375 px.

## Storage (Supabase)

Pictures are shown with `next/image` but **unoptimized** (`next.config.ts`): the browser loads the Supabase file itself. Vercel's image
optimizer is off because the Hobby plan's monthly allowance runs out (it then answers 402 and every picture breaks). Photos are not
resized for display, so keep uploads shrunk in the browser (`lib/shrink-image.ts`) where possible.

Buckets: `complaint-images` (public), `complaint-videos` (public, 50 MB, video
MIME only), `inventory-images`, `employee-documents` (public, full URL stored),
`inventory-bills` (PRIVATE, 5 MB, jpeg/png/pdf, signed links only). Bucket
definitions live in the database (`storage.buckets`), so a DB restore can erase
them; after any restore, check `listBuckets()` and recreate missing ones.
The project-wide upload cap is 50 MB (Supabase spend cap is kept on).

## Gotchas found the hard way

- **Never call `window.history.replaceState` while Next restores a back/forward
  navigation**; it deadlocks the router's action queue. `DataGrid` / `useGridUrl` write
  the URL only on a user action and never when nothing changed; keep it that way. Pass
  `null` as the state (`replaceState(null, "", url)`): with `window.history.state` Next
  skips its URL sync and `useSearchParams` would not follow.
- **Nested `Prisma.sql` / `Prisma.join` fragments inside a `$queryRaw` tagged template** become `$1`
  parameters on the dev server (Postgres "syntax error at or near $1"), although they work under tsx. Cause: in dev the
  client is cached on `global`, so a server action can get the client built by another bundle layer, whose `Sql` class
  does not recognise this layer's fragments (production does not cache it, which is why the live Restock Costs page worked).
  Compose the whole query with the `Prisma.sql` tag and pass that one object to `$queryRaw(...)` (see
  `lib/complaints-list-server.ts`, `loadAggregates` in `restock-cost-actions.ts`, `lib/inventory-lock.ts`).
- Folders starting with `_` under `app/` are not routable, handy for a throwaway
  debug page.
- The running dev server (and stray `tsx`/`next` node processes) lock Prisma's
  query-engine DLL on Windows; stop them before `prisma generate`.
- Login page in browser tests: Google Translate injects extra text inputs; target
  `input[name="username"]` / `input[name="password"]`. The form is
  react-hook-form, so set values with a real fill/type, not `.value =`.
- `deleteComplaint` deletes work times/responses by hand even though the schema
  cascades.
