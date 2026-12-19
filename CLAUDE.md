# Fahad Al-Sharq Complaint System

Maintenance-complaint, inventory and HR system for one UAE facilities company
(live at fahadalsharq.com). Roles: ADMIN, EMPLOYEE (technician), INVENTORY_MANAGER,
HR_MANAGER.

## Start here

1. This file: rules, commands, gotchas (always loaded).
2. [docs/STATE.md](docs/STATE.md): what's live, what just shipped, known issues, what's next.
3. [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md), how each area works (complaints,
   inventory, HR, storage, conventions). Read the section for the area you touch.

## Keeping the docs current

Every session that changes behaviour, data models, routes or conventions finishes by:
- updating `docs/STATE.md` (snapshot, "Recently shipped", known issues, next up:
  replace stale lines, keep it short) and the "Last updated" date;
- updating `docs/ARCHITECTURE.md` if a flow, model or convention changed;
- updating this file only for new rules, commands or gotchas;
- committing the doc changes together with the code they describe.
The repo is **public**: no credentials, customer data or staff names in docs.

## Stack
- **Next.js 15** (App Router) with React 19
- **NextAuth v5** (beta), credentials provider, JWT strategy
- **Prisma 6**, plain client (no Accelerate). PostgreSQL (Supabase-hosted pooler)
- **Supabase**: file/image storage only (not auth)
- **Tailwind CSS v4** + shadcn/ui (Radix UI)
- **Zod** + **react-hook-form** for form validation
- **pdf-lib** for report generation
- **sonner** for toast notifications

## Commands

Package manager is **pnpm** (`pnpm install`, `pnpm add <pkg>`). Dependency install scripts must be allowed in `pnpm-workspace.yaml`.

```bash
pnpm dev           # Start dev server
pnpm build         # Production build (ESLint ignored during build)
pnpm lint          # Run ESLint
pnpm exec tsc --noEmit -p .   # Type-check
pnpm exec prisma generate      # Regenerate Prisma client (also runs on postinstall)
pnpm exec prisma migrate status
pnpm exec prisma migrate deploy   # Apply committed migrations
pnpm exec tsx scripts/backfill-building-links.ts  # Link old complaints/requests to buildings: dry run; --apply writes (see ARCHITECTURE)
```

> **The only database is production.** There is no dev/staging DB.
> - Never run `prisma migrate dev`, `migrate reset`, `db push`, `db seed`, or
>   `migrate diff --shadow-database-url …`; they can wipe or overwrite live data
>   (a shadow-database diff against `DIRECT_URL` wiped it once).
> - Write migration SQL by hand under `prisma/migrations/<timestamp>_<name>/migration.sql`
>   (additive changes only), then `prisma migrate deploy`.

## Environment Variables

Required in `.env`:
```
DATABASE_URL=                          # Pooled Postgres URL (postgresql://, Supabase pooler)
DIRECT_URL=                            # Direct (non-pooled) DB URL (for migrations)
AUTH_SECRET=                           # NextAuth secret
NEXT_PUBLIC_SUPABASE_URL=              # Supabase project URL
NEXT_PRIVATE_SUPABASE_SECRET_DEFAULT_KEY=  # Supabase service role key (server only)
```

## Architecture

```
app/
  (auth)/
    login/                  # Login page + server action
    dashboard/
      admin/                # ADMIN role only (guarded in layout AND every page via withRole)
        buildings/          # Manage buildings
        complaint/[slug]/   # View/respond to a complaint
        complete/           # Completed complaints
        incomplete/         # Incomplete complaints
        pending/            # Pending complaints
        customers/          # Customer list
        employees/          # Employee management
        reports/            # PDF report generation
        *IsPrivate/         # "Private Complaints" nav pages (open on Type = Private; type=all shows everything)
        private-earnings/   # Amounts charged on private jobs, per month
        inventory/          # Items, restock (+costs), requests, transactions, usage report
        hr/                 # Attendance, alerts, leave, salary summary, technician report, inquiries inbox (+ hrReportActions PDFs)
        employees/[slug]/   # HR profile tabs: hr, documents, penalties, handovers, letters, activity…
      employee/             # EMPLOYEE role only (+ inventory, leave, passport, My Inquiries)
        complaint/[slug]/   # View/respond to a complaint
        complete/
        incomplete/
        pending/
        reports/
      inventory_manager/    # INVENTORY_MANAGER role only (+ My Inquiries)
      hr_manager/           # HR_MANAGER role only (+ inquiries inbox)
      components/           # Shared dashboard components + most server actions (complaints, inventory, reports;
                            #   reportActions.ts is ~65 KB: grep, never read whole; its letterhead PNG is lib/pdf-assets/)
        shell/              # Every role's layout: RoleLayout + sidebar + header; role-nav.ts = each role's sidebar (the nav map)
        inquiries/          # Employee inquiries: sender list + form, admin/HR inbox + detail + reply form, actions.ts (thin auth wrappers)
  (landing)/page.tsx        # Public marketing home page
  complain/                 # Public complaint submission form
  private-complain/         # Private complaint submission form (isPrivate = true)
  api/
    complaints/route.ts     # Public complaint intake (validation, 24h duplicate check, uploads)
    complaints/video-upload-url/  # Signed URL for direct browser → Supabase video upload
    buildings/route.ts      # Buildings API endpoint
  generated/prisma/         # Prisma client output (do not edit, gitignored)

lib/
  prisma.ts                 # Singleton Prisma client
  supabaseAdmin.ts          # Supabase admin client (server-side only)
  authz.ts                  # getActor / requireRole / requireHrAccess for server actions
  page-guard.tsx            # withRole(roles, Page) for dashboard pages
  dubai-time.ts             # Dubai-time formatting for server-rendered dates
  hr-*.ts                   # HR dates (Dubai strings), payroll, leave, roles, salary summary
  inventory-units.ts        # Units of measure: UnitRef, formatQty, isValidQtyForUnit, QTY_EPSILON (client-safe); inventory-units-server.ts = DB side
  inventory-*.ts            # bills, request-building mapping, unit admin rules/safety
  messages-ar.ts            # English→Arabic message dictionary (translateMessage)
  notify.ts                 # toast / showAlert / askConfirm, translated; use instead of sonner/alert
  activity-log.ts           # logActivity; call after every successful write
  notifications.ts          # notify(), in-app notifications to roles/users (bell in every header)
  inquiries.ts              # Employee inquiries: labels, limits, Zod schemas, paths (client-safe); inquiries-server.ts = the actions' core
  signature-server.ts       # isValidSignature for base64 PNG signatures
  xlsx-reports.ts           # Excel workbook builders (exceljs)
  utils.ts                  # cn() utility

auth.ts                     # NextAuth config (root level)
prisma/schema.prisma        # DB schema
components/ui/              # shadcn/ui components
```

## Data Models (Key)

- **User**: roles are `ADMIN`, `EMPLOYEE`, `INVENTORY_MANAGER`, `HR_MANAGER`
- **Complaint**: has `isPrivate` flag; linked to building (`buildingId`; `buildingName` is only a text snapshot), assigned employee, responses, work times
- **ComplaintResponse**: employee/admin replies to a complaint
- **WorkTimes**: tracks when employees work on complaints; stores digital signatures (base64)
- **Buildings**: list of buildings with emirate; complaints and inventory requests point to them by `buildingId` (show the CURRENT name
  with `lib/building-link.ts`, filter with `lib/building-link-server.ts`; never by the stored `buildingName` text alone). Exception: a **private** complaint's building
  is typed by the customer (`buildingId` null, text kept as typed): never link it or match it to a building by name
- **Inventory / InventoryTransaction / InventoryRequest / EmployeeInventory / ComplaintInventoryUsage**: stock, restocks, requests, technicians' own stock, usage per complaint
- **HR:** EmployeeProfile, AttendanceRecord, EmployeeDocument, AirlineTicket, Penalty, Bonus (`kind` BONUS/INCENTIVE/OVERTIME), EmployeeAllowance,
  PassportHandover, LeaveRequest, LeaveSalaryPayment, JointLetter, ActivityLog; see docs/ARCHITECTURE.md
- **EmployeeInquiry**: inquiry or suggestion from a technician / the inventory manager to ADMIN + HR_MANAGER (`type`, `status` OPEN/ANSWERED/CLOSED, one editable `reply` + `repliedById`/`repliedByName`/`repliedAt`); see ARCHITECTURE, "Employee inquiries"
- Complaint **status is computed** from WorkTimes, never stored

## Auth & Role Guarding

- Auth uses credentials (username + bcrypt password), **not** email/OAuth
- Session includes `id`, `role`, `username`
- Every exported function in a `"use server"` file is a public endpoint: start each action with
  `requireRole([...])` / `requireHrAccess()` from `lib/authz.ts`, and take "who is acting" from it,
  never from a client-supplied id. `requireRole` reads the role from the database (cached per
  request), so a deleted or demoted user loses access at once even though the JWT lives 30 days
- Layouts check the role (each role's `layout.tsx` is `<RoleLayout role=...>`, which compares the session's JWT role), but layouts
  alone are bypassable; every dashboard page also exports `withRole([...], Page)` from `lib/page-guard.tsx`.
  `session.user.role` / `.username` are typed (`types/next-auth.d.ts`): no `as any` casts
- `NotAuthorized` component is returned (not redirect) when role check fails

## Gotchas

- **Navigation:** sidebar/menu links are `NavLink`, code navigation uses `useNavRouter()` (progress bar), saves refresh with `router.refresh()` (never `window.location.reload()`), background polling uses GET routes, not server actions. See ARCHITECTURE, "Navigation and loading"
- **Server region** is `bom1` (Mumbai, `vercel.json`), next to the database; a function in another region pays ~1 s per query
- **Prisma client output** is at `app/generated/prisma` (non-standard location); import from there, not `@prisma/client`
- **Server Actions body size limit** is 5mb (set in next.config.ts), needed for image uploads
- **Supabase is storage only**: project `koxptzqfmeasndsaecyo.supabase.co`; buckets listed in docs/ARCHITECTURE.md
- Every new user-facing message string needs its Arabic in `MESSAGES_AR` (`lib/messages-ar.ts`)
- No automated tests: verify in the browser (`.claude/launch.json` → `dev`) and say what you checked in the commit
- `NEXT_PRIVATE_SUPABASE_SECRET_DEFAULT_KEY` must never be exposed to the client (server-only)
- The server runs in UTC: format server-rendered dates with `lib/dubai-time.ts`, not `toLocaleString()`
- pdf-lib uses Helvetica (WinAnsi): pass text through `toWinAnsi` (`lib/pdf-text.ts`) and check signatures with `isValidSignature` before `embedPng` (a corrupt PNG hangs pdf-lib)
- Restock money: `InventoryTransaction.cost` is the **VAT-inclusive total**; VAT is `vatRate`/`vatAmount` (null on pre-VAT rows); always compute with `lib/vat.ts`, in whole fils, never from client numbers
- Private-job money: `Complaint.chargedAmount` is likewise the **VAT-inclusive total**, with `chargedVatRate`/`chargedVatAmount` nullable (null = recorded before VAT); use `lib/private-charge.ts` (`chargeFigures`/`chargeTotals`), never add or print `chargedAmount` as "labour"
- Quantities and units: never print or validate a quantity with a bare `item.unit`; a custom unit is `unit = CUSTOM` + `customUnitId`.
  Select `...UNIT_SELECT` (or `include: WITH_UNIT`) wherever an item's unit is read and pass the row (or `unitRef(row)`) to
  `formatQty` / `isValidQtyForUnit` / `qtyStep` (`lib/inventory-units.ts`; the types reject the bare enum on purpose)
- Allowances: never read `EmployeeProfile.allowances` alone as "the allowances"; it is only the older lump sum. Money on a payslip comes from `computePayslip`
  (`lib/hr-payroll.ts`) fed with `allowanceItems` from `getAllowanceItemsForMonth` / the summary builder, never from a hand-rolled sum
- Leave-salary payments are **instalments** (`LeaveSalaryInstalment`): never read `LeaveSalaryPayment.paidAmount` / `paymentDate` as the truth (a cache kept equal to the instalments in the same transaction); use `getLeaveSalaryRows` / `summariseInstalments`. A form that edits a financial row must send the row's `updatedAt` and the action must compare it with the row it reads under the lock (never against a value it read itself)
- Check-then-write that must not race (name uniqueness, overlapping months, caps on totals): one `$transaction` + `pg_advisory_xact_lock(hashtext('<topic>'), <id>)`
- Stock changes must be atomic: conditional `updateMany` / transactions, compare with `QTY_EPSILON`
- Raw SQL with fragments: build the whole query with `Prisma.sql` and pass that one object to `$queryRaw(...)`; never nest
  `Prisma.sql` / `Prisma.join` inside a tagged `$queryRaw` template (on the dev server they become `$1` parameters, see ARCHITECTURE)
- ESLint errors are ignored during `next build`; fix them separately with `pnpm lint`
- Parallel sessions share the one production DB: give temporary test data a name no other session uses (not just `ZZ-TEMP…`) and delete only rows you created by id, another session's cleanup by name pattern deleted a colleague's items once
- The `(auth)` route group is a layout group only; it does not add `/auth` to the URL

## Code Style

- TypeScript throughout; prefer `lib/authz` over `(session.user as any).role` casts
- Server Actions in `actions.ts` files co-located with their route
- shadcn/ui components are in `components/ui/`; extend, don't replace
- Forms use Zod schemas + react-hook-form + `@hookform/resolvers`
- No em or en dashes in user-facing text, docs, comments or commit messages. Use a comma, colon, parentheses or a new sentence; an empty value shows "-"; numeric ranges use a plain hyphen (2026-2027)
- A table row that leads somewhere uses `LinkRow` from `components/ui/link-row.tsx` (or `rowHref` of `DataGrid`), with a real `<a>` in the first cell
- Long lists the user sorts / pages / selects use `DataGrid` (`components/ui/data-grid.tsx`, TanStack Table); bounded tables stay plain shadcn `Table`. See ARCHITECTURE, "Tables"