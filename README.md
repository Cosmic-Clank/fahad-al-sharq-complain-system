# Fahad Al-Sharq Complaint System

Maintenance-complaint, inventory and HR system for a facilities-maintenance company in the UAE.

- **Customers** file maintenance complaints (and private jobs) through public forms, with photos and video.
- **Technicians** work the complaints, record visits with signatures, request and return stock, and log the materials they used.
- **Admins and the inventory manager** run the warehouse: items, units, restocks with costs and VAT, purchase orders, suppliers, requests and returns.
- **Admins and the HR manager** run HR paperwork: employee profiles and documents, attendance, leave, salary summaries, leave salary and technician reports.
- PDF and Excel reports throughout; an Arabic toggle and in-app notifications for every role.

## Stack

Next.js 15 (App Router) with React 19, NextAuth v5 (username + password), Prisma 6 on PostgreSQL (Supabase),
Supabase Storage for files, Tailwind CSS v4 with shadcn/ui, Zod + react-hook-form, pdf-lib and exceljs.
Hosted on Vercel.

## Commands

The package manager is **pnpm**.

```bash
pnpm install                  # Install (also generates the Prisma client)
pnpm dev                      # Development server on http://localhost:3000
pnpm build                    # Production build
pnpm lint                     # ESLint
pnpm exec tsc --noEmit -p .   # Type-check
```

The app needs a `.env` with the variables listed in [CLAUDE.md](CLAUDE.md) (database URLs, auth secret, Supabase storage).

> **Warning:** there is no development database. Read the database rules in [CLAUDE.md](CLAUDE.md) before running
> any Prisma command: some of them wipe data.

## Documentation

- [CLAUDE.md](CLAUDE.md): rules, commands and gotchas for anyone changing the code.
- [docs/STATE.md](docs/STATE.md): what is live, what shipped recently, known issues, what is next.
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md): how each area works (complaints, inventory, HR, storage, conventions).
