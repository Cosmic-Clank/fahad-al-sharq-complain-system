# TODO

## UI consistency sweep + legacy cleanup (no behaviour changes)

Goal: every dashboard page looks and behaves like one app, and old hand-written code
is refactored or deleted, **without changing what any page does**. Everything touched
gets tested.

**Status 2026-12-16:** steps 1 and 2 done (standard in `docs/ARCHITECTURE.md` "UI standard", all decisions taken;
audit and fix batches in `docs/UI-AUDIT.md`); step 3 done (legacy cleanup merged). Next: wave 1 (Batch 0 shared parts +
Batch T TanStack tables / complaints server paging), then wave 2 (Batches 1 to 6).

### 1. Agree the standard first (write it in docs/ARCHITECTURE.md)
The most common pattern today (Suppliers, Low Stock, Item Groups, Purchase Returns,
Restock Costs, and now Buildings):
- page wrapper `p-4 space-y-4`, full width (no `max-w-*` centred cards);
- header strip `p-6 bg-white rounded-sm border-t-4 border-primary`: icon + `h1 text-3xl font-bold`,
  one-line `text-gray-600` description, main action button on the right;
- tables in `<Card className='p-0 overflow-hidden'>` + `overflow-x-auto`, actions column `text-right`,
  empty state `py-8 text-muted-foreground`;
- status badges, "-" for empty values, dates via `lib/dubai-time.ts`.
Decide one table style: shadcn `Table` vs react-data-table-component (`data-table.tsx`,
`inventory-data-table.tsx`, employees table). Decide one loading/empty/error style.

### 2. Audit every page against it
List each page (all four roles' sidebars are the map) with what differs: wrapper/width,
header, card nesting, table, buttons/icons, spacing, headings (`h1` sizes vary: 2xl/3xl),
dialogs, mobile width. Known odd ones to check: Units (no header strip), Employees list,
Customers, Reports, Private Earnings, HR pages (Attendance, Salary Summary, Leave),
employee (technician) pages, complaint detail.

### 3. Legacy code to refactor or delete
- `(session.user as any)` casts in layouts / login / `reportActions.ts` → `lib/authz` (the 37 lint errors).
- Role layouts duplicate each other (auth check + sidebar + header); `app/(auth)/dashboard/page.tsx` role switch.
- Four near-identical `app-sidebar.tsx` / `app-header.tsx` / `LogoutForm.tsx` copies; header avatar is a remote stock image.
- Leftover create-next-app comments ("Changed to 'new' for consistency", "Added useState", "Import your server action ..."), file-path header comments that are wrong (`// components/CustomDataTable.tsx`).
- Unused deps to check: `@prisma/adapter-neon`, `@auth/prisma-adapter`, `@prisma/extension-accelerate` (the URL is a plain Postgres one, so it does nothing; see ARCHITECTURE "Navigation and loading").
- `reportActions.ts` (~143 KB, embedded base64 assets): split assets out.
- `ComplaintsTable` hard-coded `createdAt >= 2026-01-01` (behaviour: keep as is unless the client decides).
- Server actions used for background reads on mount (`getEmirates`, `getEmployeeInventoryForComplaint`): pass from the server page or use a GET route.
- `README.md` is still the create-next-app template.

### 4. Test everything touched
No automated tests exist. For each page changed: open it in the browser pane as each role
that can see it (admin, inventory manager, HR manager, technician `test` account), check
the list, filters, every button/dialog opens, a save where safe (temporary rows named
uniquely, deleted by id), mobile width, and the Arabic toggle. Record what was checked in
the commit. Consider adding Playwright smoke tests (log in, open every sidebar page, no
console errors) so later sweeps are cheap to verify.

## Other open items
- Measure the live site after the Mumbai region move (`x-vercel-id` should show `bom1`), and
  check notification clicks, complaint-page saves and non-admin roles there (not tested yet).
- Complaints list sends every complaint since 2026-01-01 (~2 MB) to the browser: move paging/filtering to the server if it is still slow.
- Add indexes on `WorkTimes.complaintId`, `ComplaintResponse.complaintId`, `ComplaintInventoryUsage.complaintId` (additive migration).
