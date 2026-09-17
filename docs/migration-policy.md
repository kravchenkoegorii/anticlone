# Database migration policy

Prisma schema and SQL migrations are reviewed and committed together. CI applies every migration to a clean PostgreSQL database before type-checking or building applications.

- Development changes create a new migration; an applied migration is never edited or reordered.
- Production-style environments use `pnpm db:migrate:deploy`, never `migrate dev` or `db push`.
- Destructive column/type changes use expand-and-contract migrations: add the new shape, deploy compatible code, backfill, switch reads/writes, then remove the old shape in a later release.
- New required columns on populated tables are introduced nullable or with a safe default, backfilled, and made required separately.
- Every data backfill is idempotent, observable, and tested against a recent database copy before release.
- PostgreSQL backups are the rollback mechanism for destructive data changes. Application rollback must remain compatible with all already-applied migrations.
- Schema drift is an incident: stop deployment, capture a diff, and repair it with a forward migration rather than resetting a shared database.
