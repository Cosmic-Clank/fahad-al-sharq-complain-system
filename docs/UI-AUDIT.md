# UI audit (every dashboard page against the UI standard)

**Status 2026-12-17: done.** Batches 0 and T (wave 1) and 1 to 6 (wave 2) are merged into master: every page listed below as
"not yet compliant" was moved onto the standard. This file stays as the record of what was found; new pages follow
"UI standard" in `docs/ARCHITECTURE.md`. What the batches could not check in a browser is in `docs/STATE.md`, "Known issues".

Audited 2026-12-16 against "UI standard" in `docs/ARCHITECTURE.md`. Goal of the sweep: every
page looks and behaves like one app **without changing what it does**. This file is the
brief for the fix sessions: file paths, concrete differences, and the batches.

**How it was audited:** by reading the code of every page and the component it renders
(class names, headings, card/table nesting, empty states, dialogs, date formatting). The
browser pane was **not signed in** on the live site (it showed "Access Denied" on a dashboard URL), and the
test accounts' passwords are not in the repo, so **no dashboard page was opened in a browser**; mobile
findings below are derived from the classes (breakpoints, fixed widths, table scrolling), not seen on a phone.
Each fix session must open its pages at 375 px as the real check.

Legend: **OK** = complies. `strip` = header strip (`p-6 bg-white rounded-sm border-t-4 border-primary`).
`wrap` = outer wrapper. `RDT` = react-data-table-component. `shadT` = shadcn `Table`.
"Role routes" lists the same screen under each role (admin = `/dashboard/admin`, IM = `/dashboard/inventory_manager`,
EMP = `/dashboard/employee`, HR = `/dashboard/hr_manager`); one component serves them all, so it is fixed once.

## 0. Findings that apply to the whole app

1. **No `error.tsx` anywhere** (a failing server query shows Next's blank error page).
2. **Header strip is copy-pasted** in about 30 files; no shared component. Variation: some have `flex flex-wrap items-center justify-between gap-3` for an action, most do not.
3. **Hand-written `loading.tsx` copies**: `admin/loading.tsx`, `admin/complaint/loading.tsx`, `employee/loading.tsx` etc. render `<Loading text='Fetching Details...'/>` with `h-full`, while the rest use `PageLoading` (`min-h-[50vh]`, `role='status'`). Same spinner, different size and text.
4. **Two table systems** (see DECISION in the standard): RDT on 21 routes (complaints x16, employees x2, customers, items x2), shadcn `Table` on about 40.
5. **`Card` around a table is inconsistent**: `p-0 overflow-hidden` (standard, about 14 places), `p-0 overflow-x-auto` (4: Salary Summary, Leave Salary, Technician Report x3), `Card p-6` around the table (Document Alerts, Transactions, Payslips), `rounded-md border bg-white overflow-x-auto` instead of a Card (all HR profile tabs, attendance grid), no card at all (Units tables inside `Card p-4`, RDT lists).
6. **Page title is the wrong heading level or size** in: Units (`h1 text-2xl`), Report Generator (`CardTitle text-2xl`), the eight forms (`h2 text-2xl`), PO form (`h1 text-2xl`), employee profile (`h1 text-2xl sm:text-3xl font-semibold text-primary`).
7. **Width caps**: `max-w-2xl mx-auto` forms (8), `max-w-3xl` Notifications and My Passport, `max-w-2xl` My Leave, `max-w-4xl` HR Leave Requests, `max-w-6xl` PO detail, `max-w-5xl mx-auto p-6` Report Generator.
8. **Empty states**: three looks (standalone `Card p-8 text-center text-gray-500 text-sm` about 30x; in-table cell `py-8` about 11x with `text-muted-foreground`; `Card p-8 text-center` with icon in technician pages and request lists, with `text-gray-600`/no size).
9. **Dates are fine**: all server dates go through `lib/dubai-time.ts` / `lib/hr-dates.ts`; no stray `toLocaleDateString()` (the `toLocaleTimeString` in `ComplaintDetailPage` sets `timeZone: Asia/Dubai`; `en-GB` in `NotificationParts` and `lib/hr-leave.ts` is deliberate). No em or en dashes found in app code.
10. **Filters**: two styles. `Card p-4` + GET form with native `select`/`input` (Purchase Returns, Restock Costs, Private Earnings, Leave Salary, Technician Report, Usage by Building) vs `rounded-md border p-3` boxes with shadcn `Input`/`Label` (complaints, items) vs pill links (Transactions). Labels: `text-xs font-medium text-gray-600` vs `text-sm font-semibold`.
11. **Mobile hazards seen in code**: `grid-cols-3` without breakpoint in `LettersSection.tsx:244` (3 date parts) and `VatFields.tsx:76` (VAT summary); `SelectTrigger w-[180px]` in `AssignmentForm.tsx`; employees list has the "Create New / Delete Selected" buttons in a row under the table; the complaints filter boxes stack emirate/building buttons as wrapped chips (OK). shadcn `Table` scrolls itself; RDT scrolls its own body.
12. **Buttons**: the employees list hand-colours Create green (`bg-green-500`) and Delete red (`bg-red-500`); every other page uses default/outline variants.

## 1. Page-by-page

### 1a. Complaints, customers, reports (admin + technician)

| Route (role) | Main file | Differences from the standard |
|---|---|---|
| `/dashboard/admin` all, `/complete`, `/incomplete`, `/pending`; same four under `allIsPrivate`, `completeIsPrivate`, `incompleteIsPrivate`, `pendingIsPrivate` (admin, 8 routes). EMP: `/dashboard/employee` and the same 7 (8 routes) | page wrappers are 8 lines; render `components/ComplaintsTable.tsx` then `components/data-table.tsx` | **No header strip and no h1** (the page has no title at all; the sidebar is the only hint of which list you are on: all / complete / incomplete / pending, public / private). No wrapper `p-4`: the filter boxes start flush at the page edge. Filters are `rounded-md border p-3` boxes with `text-sm font-semibold` labels (Emirate, Buildings, Date, Status Summary), not the filters bar. Table is RDT directly (grey RDT theme, `striped`, 10/page), not inside a Card. Status colours are custom `Badge` greens/yellows/reds (OK vs the standard list). Type pills `rounded-full` purple/blue (Private/Public) are the only place with those colours. Behaviour to keep: URL-synced page + date filter, back-button fix, `createdAt >= 2026-01-01`, `getEmirates` server action on mount (TODO step 3 owns that). |
| `/dashboard/admin/complaint/[slug]`, `/dashboard/employee/complaint/[slug]` | `components/ComplaintDetailPage.tsx` then `components/ComplaintCard.tsx` (697 lines) | Wrapper `bg-gray-100 h-full`, no `p-4 space-y-4`, no strip. Own design: white `shadow-md` card, `h3 text-xl`, `text-xs` rows, icons in many colours. Dialogs `max-w-2xl` (standard `sm:max-w-md/lg`; fine for detail). Has `loading.tsx` (hand-written copy). Related: `ComplaintChargeCard`, `ComplaintResponseForm`, `ComplaintInventoryForm`, `AssignmentForm` (`SelectTrigger w-[180px]`). DECISION NEEDED (wrap only, recommended). |
| `/dashboard/admin/customers` | `admin/customers/page.tsx`, `customers/components/CustomersTable.tsx` | No strip, no h1, no wrapper padding (`<div className=''>`). RDT with all columns sortable, no Card; no row link; column titles `Cust Name`, `Cust Email` abbreviations; empty value falls back per column (`-` only for building). Highlighted "This Month >= 2" cell uses inline red hex styles. |
| `/dashboard/admin/reports`, `/dashboard/employee/reports` | `components/ReportGenerator.tsx` | Wrapper `mx-auto max-w-5xl p-6` (centred, not `p-4 space-y-4`); title is `CardTitle text-2xl` inside `Card shadow-sm`, no strip; shadcn `Select` filters; a raw `<table>` for the preview (line 458); toasts via notify (OK). |
| `/dashboard/admin/buildings` | `admin/buildings/BuildingsClient.tsx` | **OK** (reference page). Dialog `sm:max-w-md` OK. |

### 1b. Inventory (admin = `/dashboard/admin/inventory/...`, IM = `/dashboard/inventory_manager/...`; one component serves both)

| Route (role routes) | Main file | Differences from the standard |
|---|---|---|
| All Items: admin `/inventory`, IM `/` | `components/InventoryTable.tsx` then `inventory-data-table.tsx` | **No strip/h1**, no wrapper `p-4 space-y-4` (inner `p-4` wrapper only). Low-stock banner `mx-4 mt-4 ... border-amber-300 bg-amber-50` above the table. Filters are three `rounded-md border bg-white p-3` bars (search, group, bulk move). RDT with row selection, `customStyles` (own theme), image column 40 px, empty-state inside RDT `noDataComponent` (`p-6 text-gray-500`). Mobile: many columns, RDT scroll. |
| Item detail: `/item/[id]` | `components/InventoryDetailPage.tsx` then `InventoryItemCard.tsx` | Wrapper `p-4 space-y-4` OK but **no strip**: title `h1 text-3xl font-bold` is inside `Card p-6` next to the image (three `Card p-6` sections). Many dialogs (adjust, edit). `AdjustStockDialog`, `DeliveryEditButtons`, `RestockEditButtons` own their dialogs. |
| New Item: admin `/inventory/new`, IM `/new` | `components/AddInventoryForm.tsx` | Form-page variant: `max-w-2xl mx-auto space-y-3 p-4`, strip with `h2 text-2xl font-bold`, field cards `p-6 border-l-4`. |
| Restock: `/restock/[id]` | `components/RestockForm.tsx` | Same form-page variant (`h2 text-2xl`), blue info card `border-l-4 border-blue-500`. |
| Item Groups: `/groups` | `components/ItemGroupsClient.tsx` | **OK** (strip + action, Card p-0, dialogs). Empty state `py-10` (others `py-8`). |
| Units: `/units` | `components/UnitsClient.tsx` | **No strip**; wrapper `p-4 sm:p-6 space-y-6`; `h1 text-2xl font-bold` with icon inside the h1; description `text-sm text-gray-500`; two `Card p-4` each with `h2 font-semibold mb-3` and a bare `Table` (no `p-0 overflow-hidden`); button `Add unit` with `mr-1` icon instead of `gap-2`; dialog `sm:max-w-md` OK. Small. |
| Low Stock: `/low-stock` | `components/LowStockPage.tsx`, `LowStockTable.tsx`, `MinimumStockTable.tsx` | **OK** (reference). Empty states `Card p-8 text-center text-gray-600` (vs `text-gray-500 text-sm`). |
| Transactions: `/transactions` | `components/InventoryTransactionsPage.tsx` | Strip OK. Table sits inside `Card p-6` together with the type pills and a blue notice (not `p-0 overflow-hidden`); empty text is a bare `<p text-sm text-gray-500>`; pill filters instead of the filters bar. |
| Usage by Building: `/usage-report` | `components/UsageByBuildingReport.tsx` | **OK** (reference): strip, `Card p-4` filters, per-building `Card p-0 overflow-hidden`. |
| Restock Costs: `/restock-costs` | `components/RestockCostsReport.tsx` | **OK** (reference). Uses `text-gray-500 text-sm` empty Card. |
| Purchase Orders list: `/purchase-orders` | `components/PurchaseOrderList.tsx` | **OK** (strip + action, stat tiles `p-4`, `Card p-0 overflow-hidden`). |
| PO detail: `/purchase-orders/[id]` | `components/PurchaseOrderDetail.tsx` | Strip OK; wrapper `p-4 space-y-4 max-w-6xl` (width cap); 3 tables each in `Card p-0 overflow-hidden` OK; `translate='no'` on h1 OK. |
| PO new/edit: `/purchase-orders/new`, `/[id]/edit` | `components/PurchaseOrderForm.tsx`, `PurchaseOrderFormPage.tsx` | Form-page variant `max-w-4xl mx-auto space-y-3 p-4`; strip with `h1 text-2xl font-bold` (only form with an h1; others use h2); content `Card p-6`. |
| Purchase Returns: `/purchase-returns` | `components/PurchaseReturnsPage.tsx` | **OK** (reference). |
| Suppliers: `/suppliers` | `components/SuppliersClient.tsx` | **OK** (reference). |
| Returns from technicians: `/returns`, `/returns/new` | `components/ReturnsPage.tsx`, `ReturnsClient.tsx`, `ReturnCard.tsx`, `ReturnForm.tsx` | List: strip OK, but the action (`Record a Return`, wrapped in a `Link`) sits in an inner row with `mb-2` instead of the strip being the flex row; empty = `Card p-8 text-center` with icon and no `text-gray-500 text-sm`; items are cards not a table (fine). `/returns/new`: form-page variant (`h2 text-2xl`). Shared with EMP routes `/returns`, `/returns/new`. |
| Requests: admin `/inventory/requests`, IM `/employees/requests` | `admin/inventory/requests/page.tsx` + `inventory_manager/employees/requests/page.tsx` (near duplicates), `RequestFilterClient.tsx`, `RequestGroupCard.tsx`, `RequestApprovalCard.tsx`, `RequestDateFilter.tsx`, `ListCapNotice.tsx` | Strip OK; below it a `RequestDateFilter` (own `p-4 space-y-4` wrapper, Card) and a list of `Card p-6` groups; empty `Card p-8 text-center` with `h-12 w-12 text-gray-300` icon. Page code duplicated across the two roles. |

### 1c. HR (admin `/dashboard/admin/hr/...`; HR manager `/dashboard/hr_manager/...` re-uses the same views)

| Route (role routes) | Main file | Differences from the standard |
|---|---|---|
| Attendance: admin `/hr/attendance`, HR `/attendance` | `admin/hr/attendance/page.tsx`, `components/AttendanceSheet.tsx`, `AttendanceDayDialog.tsx` | Strip OK. Month grid is a raw `<table text-xs>` in `rounded-md border bg-white overflow-x-auto` (allowed wide table). Amber notice banner above it. |
| Document Alerts: `/hr/alerts`, HR `/alerts` | `admin/hr/alerts/AlertsView.tsx` | Strip OK; table inside `Card p-6` (standard `p-0 overflow-hidden`). |
| Salary Summary: `/hr/salary-summary`, HR `/salary-summary` | `admin/hr/salary-summary/SalarySummaryView.tsx` | Strip OK; actions are three outline buttons in the strip row; table in `Card p-0 overflow-x-auto` (should be `overflow-hidden`). |
| Leave Requests: `/hr/leave`, HR `/leave` | `admin/hr/leave/LeaveRequestsView.tsx`, `LeaveSection.tsx` | Strip OK but wrapper `p-4 space-y-6 max-w-4xl` (width cap, 6 spacing); `h2 text-lg` sections OK. |
| Leave Salary: `/hr/leave-salary`, HR `/leave-salary` | `admin/hr/leave-salary/LeaveSalaryView.tsx` | Strip OK; filter `Card p-4` with native selects OK; table `Card p-0 overflow-x-auto`; stat tiles OK. |
| Technician Report: `/hr/technician-report`, HR `/technician-report` | `admin/hr/technician-report/TechnicianReportView.tsx`, `TechnicianReportForm.tsx` | Strip OK; form uses `flex items-end gap-3 flex-wrap` OK; 3 tables in `Card p-0 overflow-x-auto`. |
| Employees list: admin `/employees`, HR `/employees` | `admin/employees/page.tsx`, `employees/components/data-table.tsx` (also `hr_manager/employees/page.tsx`) | **No strip/h1**, no wrapper padding (`<div className=''>`); RDT inside no Card; "Create New" (green) and "Delete Selected" (red) buttons **below** the table, right-aligned, hand-coloured; the `AlertDialog` with `Loading` inside the confirm; success/error shown as an inline banner under the table instead of toast. HR manager variant hides the buttons (`canManage=false`). |
| Create employee: `/employees/create` | `admin/employees/create/page.tsx`, `components/EmployeeForm.tsx` | Own look: page is `flex items-center justify-center min-h-screen bg-gray-100 p-4` (a second full-screen grey page inside the layout), form `w-full max-w-md rounded-lg bg-white p-6 shadow-md` with `h2 text-2xl font-semibold`; no strip, not the form-page variant, leftover comment header in `page.tsx`. |
| Employee profile shell (every tab) | `admin/employees/[slug]/layout.tsx`, `components/ProfileShell.tsx`, `ProfileTabs.tsx` (HR manager copy imports these; `hr_manager/employees/[slug]/*` are one-line re-exports) | Own design (see DECISION): wrapper `w-full px-4 sm:px-6 lg:px-12 py-8 space-y-6`, frosted card `bg-white/60 backdrop-blur-md rounded-xl`, `h1 text-2xl sm:text-3xl font-semibold text-primary`, info grid; tabs are a scrolling `nav` (mobile OK). `loading.tsx` present. |
| Profile tab `Details` (index) | `[slug]/page.tsx`, `components/EmployeeDetails.tsx` | `w-full space-y-10`, timeline style `border-l-2 border-primary/30 pl-6`, `h2 text-xl sm:text-2xl text-primary`; unique look. |
| Tab `HR Profile` | `[slug]/hr/page.tsx`, `hr/components/HrProfileForm.tsx`, `LeaveSalaryCard.tsx` | `space-y-6`; form in `bg-white rounded-lg border p-6 space-y-4 max-w-2xl` (plain div, not Card); `LeaveSalaryCard` is `Card p-6 max-w-2xl`. |
| Tab `Documents` | `documents/components/DocumentsSection.tsx` | `h2 text-lg`, grid of `Card p-4` OK, empty `Card p-8 text-center text-gray-500 text-sm` OK, dialogs. |
| Tab `Tickets` | `tickets/components/TicketsSection.tsx` | Table in `rounded-md border bg-white overflow-x-auto` (not Card). |
| Tab `Penalties` (+ bonuses) | `penalties/components/PenaltiesSection.tsx` | Two tables, same wrapper style; two sections `space-y-8` (standard `space-y-4`); empty Cards OK. |
| Tab `Allowances` | `allowances/components/AllowancesSection.tsx` | Two tables same wrapper; in-table empty cell `py-6` (standard `py-8`); `space-y-8`. |
| Tab `Leave` | `leave/page.tsx` + `admin/hr/leave/LeaveSection.tsx` | Cards of requests, dialogs (3); empty Card OK. |
| Tab `Leave Salary` | `leave-salary/page.tsx`, `components/LeaveSalarySection.tsx` | Stat tiles `Card p-4` in `grid-cols-2 lg:grid-cols-4` OK; table in `rounded-md border` wrapper; 4 dialogs. |
| Tab `Attendance` | `attendance/page.tsx`, `components/EmployeeAttendance.tsx` | Month nav + table in `rounded-md border bg-white overflow-x-auto`. |
| Tab `Payslips` | `payslips/page.tsx` | `space-y-4 max-w-3xl` (width cap); table inside `Card p-6`; notes card `p-4`. |
| Tab `Letters` | `letters/components/LettersSection.tsx` | Cards; **`grid grid-cols-3` without breakpoint at line 244** (mobile). |
| Tab `Handovers` | `handovers/components/HandoversSection.tsx` | Cards, dialogs OK. |
| Tab `Activity` | `activity/page.tsx` | `h2 text-lg`, `Card p-3` rows with Badges; empty Card OK. |

### 1d. Technician (EMP) pages

| Route | Main file | Differences from the standard |
|---|---|---|
| `/dashboard/employee/inventory` (My Inventory Requests) | `employee/inventory/page.tsx` (191 lines) | Strip OK; request groups as `Card p-6 space-y-3`; empty `Card p-8 text-center` with icon (no `text-gray-500 text-sm`). Status badge colours defined locally (`STATUS_STYLE`, `statusColor`), may differ from the standard palette. |
| `/dashboard/employee/inventory/request` | `employee/inventory/request/page.tsx`, `components/RequestInventoryForm.tsx` | Form-page variant (`h2 text-2xl`). |
| `/dashboard/employee/my-inventory` (My Stock) | `employee/my-inventory/page.tsx` | Strip OK (double quotes in JSX, otherwise same); item cards `Card p-4 flex flex-col gap-3`, empty icon Card. |
| `/dashboard/employee/returns`, `/returns/new` | `employee/returns/page.tsx`, `employee/returns/new/page.tsx` (+ `ReturnCard`, `ReturnForm`, `RequestDateFilter`) | List strip OK, empty Cards `p-8 text-center` (no size/colour classes); new = form-page variant. |
| `/dashboard/employee/leave` | `employee/leave/page.tsx`, `leave/components/LeaveRequestForm.tsx`, `EditLeaveButton.tsx`, `CancelLeaveButton.tsx` | Strip OK; wrapper `max-w-2xl` (cap); sections use `h2 text-lg` + `Card p-4 text-sm`. |
| `/dashboard/employee/passport` | `employee/passport/page.tsx`, `passport/components/PassportRequestForm.tsx` | Strip OK; wrapper `max-w-3xl` (cap). |
| `/dashboard/employee/notifications` (and admin / IM / HR) | `components/NotificationsPage.tsx`, `NotificationsClient.tsx` | Strip OK; wrapper `p-4 space-y-4 max-w-3xl` (cap). One component, 4 role routes. |
| Technician complaints, reports | see 1a | |

### 1e. Misc admin

| Route | Main file | Differences from the standard |
|---|---|---|
| `/dashboard/admin/private-earnings` | `admin/private-earnings/page.tsx` (225 lines) | **OK** (strip, `Card p-4` filter form, stat tiles, `Card p-0 overflow-hidden`); two tables; uses `DownloadPdfButton` from `admin/hr/components`. |
| Roles' landing pages | `dashboard/page.tsx`, `hr_manager/page.tsx` (redirect), `admin/page.tsx` etc. | Landings are the complaints list (admin, EMP), items list (IM), redirect to employees (HR). Handled by the batches above. |
| Role layouts / sidebars / headers / `loading.tsx` | `*/layout.tsx`, `*/components/app-sidebar.tsx`, `app-header.tsx` | **Out of this sweep** (TODO step 3 dedupes them). Only note: `loading.tsx` copies (finding 3). |

## 2. Shared components: change these first

A change here shows on many pages, so it is Batch 0 (alone, before the others start):

| Component | Used by | Why it must be first |
|---|---|---|
| NEW `components/PageHeader.tsx` (strip: icon, title, description, optional action) | every page in every batch | Once it exists, every batch swaps its copy-pasted strip for it; creating it inside a batch would conflict. |
| NEW `components/EmptyState.tsx`, NEW `app/(auth)/dashboard/error.tsx`, unify the hand-written `loading.tsx` copies onto `PageLoading` | all batches | Decides empty/loading/error once. |
| `components/ui/card.tsx`, `table.tsx`, `dialog.tsx`, `button.tsx`, `badge.tsx`, `link-row.tsx` | every page | Only touch for a standard-wide reason; any edit moves every page. Avoid unless needed. |
| `components/data-table.tsx` (complaints RDT), `ComplaintsTable.tsx` | 16 routes (admin + EMP) | Batch T (grid migration + server paging), then Batch 1 for the page chrome. |
| `employees/components/data-table.tsx` | admin + HR employees list | Batch T, then Batch 4. |
| `components/inventory-data-table.tsx`, `InventoryTable.tsx` | admin `/inventory`, IM `/` | Batch T, then Batch 2. |
| `admin/customers/components/CustomersTable.tsx` | admin customers | Batch T, then Batch 1. |
| `components/NotificationsPage.tsx` | 4 role routes | Single owner: Batch 6. |
| `components/ReportGenerator.tsx` | admin + EMP reports | Single owner: Batch 1. |
| `admin/hr/components/DownloadPdfButton.tsx` | HR views, profile tabs, private earnings | Single owner: Batch 4; do not change its props. |
| `ReturnForm`, `RequestInventoryForm`, `ReturnCard`, `RequestDateFilter`, `RequestGroupCard` | admin/IM inventory AND technician pages | Owned by Batch 3; the technician batch (6) must not edit them, only the `employee/**` page files. |
| `LeaveDetailsFields.tsx` | technician leave form and HR leave | Owned by Batch 5; Batch 6 may not edit it. |

## 3. Fix batches (disjoint files)

Order (updated 2026-12-16 after the table decision): **wave 1 = Batch 0 and Batch T in parallel** (disjoint files), then
**wave 2 = Batches 1 to 6 in parallel**, cut from master after wave 1 is merged (no file appears in two batches of the same wave).
Sizes: S under 5 files, M 5 to 12, L more.

**Batch T (tables, wave 1):** NEW shared grid on shadcn `Table` + `@tanstack/react-table` (sort, paging, page size, selection,
URL-synced state, whole-row links); migrate the four react-data-table lists (complaints, employees, customers, items) onto it;
complaints list paged and filtered on the server; remove `react-data-table-component`. Owns the four list components, their
data loading, and the complaint list route files only as far as data fetching needs. No page chrome (strips, wrappers): that is
wave 2. Size L.

| # | Batch | Files owned | Work | Size |
|---|---|---|---|---|
| 0 | **Shared foundations** | NEW `components/PageHeader.tsx`, `components/EmptyState.tsx`, NEW `app/(auth)/dashboard/error.tsx`; every `loading.tsx` (`admin/loading.tsx`, `admin/complaint/loading.tsx`, `employee/loading.tsx`, `employee/complaint/loading.tsx`, IM/HR roots) | Create the shared pieces from the standard, port 2 reference pages to prove them (Suppliers, Buildings), unify loading files. No other page touched. | S to M |
| 1 | **Complaints, customers, reports** | `components/ComplaintsTable.tsx`, `data-table.tsx`, `ComplaintDetailPage.tsx`, `ComplaintCard.tsx`, `ComplaintChargeCard.tsx`, `ComplaintResponseForm.tsx`, `ComplaintInventoryForm.tsx`, `AssignmentForm.tsx`, `ReportGenerator.tsx`, `admin/customers/**`, the 16 + 2 complaint list/detail route wrappers (admin and EMP), `admin/reports`, `employee/reports` | Add strip + title per list (all / complete / incomplete / pending, public / private), wrapper `p-4 space-y-4`, filters bar + table card, customers strip + Card, report generator onto the standard frame, complaint detail wrapper (per DECISION). Keep URL sync, paging, 2026-01-01 filter. | L |
| 2 | **Inventory lists and reports** | `components/InventoryTable.tsx`, `inventory-data-table.tsx`, `InventoryTransactionsPage.tsx`, `UnitsClient.tsx`, `UnitsPage.tsx`, `ItemGroupsClient.tsx`, `LowStock*`, `MinimumStockTable.tsx`, `SuppliersClient.tsx`, `PurchaseOrderList.tsx`, `PurchaseOrderDetail.tsx`, `PurchaseReturnsPage.tsx`, `RestockCostsReport.tsx`, `UsageByBuildingReport.tsx`, `ReturnsPage.tsx`, `ReturnsClient.tsx`, `ListCapNotice.tsx`, `InventoryExportButtons.tsx` | Items list gets strip + card around the Batch T grid; Units onto the standard; Transactions table card; PO detail full width; mostly already compliant (swap strip for `PageHeader`). Admin + IM routes follow for free (shared components). | M |
| 3 | **Inventory forms, requests, item detail** | `components/InventoryItemCard.tsx`, `InventoryDetailPage.tsx`, `AddInventoryForm.tsx`, `RestockForm.tsx`, `ReturnForm.tsx`, `ReturnCard.tsx`, `RequestInventoryForm.tsx`, `RequestFilterClient.tsx`, `RequestGroupCard.tsx`, `RequestApprovalCard.tsx`, `RequestDateFilter.tsx`, `PurchaseOrderForm.tsx`, `PurchaseOrderFormPage.tsx`, dialogs (`AdjustStockDialog.tsx`, `DeliveryEditButtons.tsx`, `RestockEditButtons.tsx`, `PurchaseOrderButtons.tsx`, `PurchaseReturnButtons.tsx`, `ReceiveDeliveryForm.tsx`, `VatFields.tsx`), `admin/inventory/requests/page.tsx`, `inventory_manager/employees/requests/page.tsx` | Form-page variant (title to h1 text-3xl), item detail title into a strip, request pages empty state, `VatFields` `grid-cols-3` mobile fix. Dialog sizes. | L |
| 4 | **HR pages + employees list** | `admin/hr/**` (all views, attendance sheet, `DownloadPdfButton`), `admin/employees/page.tsx`, `employees/components/data-table.tsx`, `employees/create/**`, `hr_manager/employees/page.tsx`, `hr_manager/alerts`, `hr_manager/leave*`, `hr_manager/salary-summary`, `hr_manager/technician-report`, `hr_manager/attendance` | Alerts card, Leave Requests width, strip for employees list, move Create/Delete to the strip and the standard buttons, toast instead of inline banner, create-employee form to the form-page variant, `p-0 overflow-hidden` cards. | M |
| 5 | **Employee profile (all tabs)** | `admin/employees/[slug]/**` including `layout.tsx`, `components/ProfileShell.tsx`, `ProfileTabs.tsx`, `EmployeeDetails.tsx`, `EmployeeEditDialog.tsx`, all 11 tab folders, `LeaveDetailsFields.tsx`; `hr_manager/employees/[slug]/**` are one-line re-exports (nothing to edit) | Profile shell per DECISION; tab tables to the standard card; spacing `space-y-4`; payslips and HR profile width caps; `LettersSection` mobile grid. | M to L |
| 6 | **Technician + misc** | `employee/**` page files (`inventory`, `inventory/request`, `my-inventory`, `returns`, `returns/new`, `leave`, `passport` and `leave/components/*`, `passport/components/*`), `components/NotificationsPage.tsx`, `NotificationsClient.tsx`, `NotificationParts.tsx`, `admin/private-earnings/page.tsx`, `admin/buildings/**` | Width caps, empty-state text, strip via `PageHeader`; notifications full width. Must not edit the shared components owned by Batches 1 to 3. | S to M |

Cross-batch rule: Batches 1 to 6 may import `PageHeader` / `EmptyState` from Batch 0 but must
not edit them; a needed change goes back to Batch 0's owner.

## 4. Pages that already comply (reference set for the new standard)

Suppliers, Item Groups (only its `py-10` empty state), Low Stock, Usage by Building, Restock Costs, Purchase Orders list, Purchase Returns,
Buildings, Private Earnings, Salary Summary, Leave Salary, Technician Report, Attendance Sheet (grid exception), Inventory Requests (strip),
Returns list, My Stock, My Returns, My Inventory Requests, My Leave and My Passport (except width), Notifications (except width),
HR profile `Documents`, `Handovers`, `Activity` tabs (content).
Not yet compliant (largest gaps): all 16 complaint lists, Customers, Employees list, All Items, Units, Report Generator, complaint detail,
Create Employee, employee profile shell and its tab tables, the eight form pages, Document Alerts, Transactions, Payslips.
