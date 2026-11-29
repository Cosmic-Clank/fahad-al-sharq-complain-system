# Agent instructions

All project instructions live in [CLAUDE.md](CLAUDE.md) — read it first, then
[docs/STATE.md](docs/STATE.md) and the relevant part of
[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md). Don't copy their content here;
this file only points to them so the two can't drift apart.

The one rule to know before running anything:

> **The only database is production.** Never run `prisma migrate dev`,
> `migrate reset`, `db push`, `db seed`, or `migrate diff --shadow-database-url …`.
> Hand-write additive migration SQL and apply it with `pnpm exec prisma migrate deploy`.

Use pnpm, not npm.
