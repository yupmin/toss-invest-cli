# 0009. Run local database queries through Prisma ORM

- Status: Accepted
- Date: 2026-12-01
- Supersedes: the driver layer described in ADR 0008

## Context

Local database access had two parallel SQL implementations. This ADR uses Prisma ORM for one shared query layer while keeping ADR 0008's tables, TLS rules, UTC timestamps, and `config database generate` behavior.

## Decision

- Prisma ORM **7.10.1**, pinned in `package.json` (`@prisma/client` at runtime; `prisma` CLI dev-only).
- Models in `prisma/sqlite/schema.prisma` and `prisma/mysql/schema.prisma`. `db:generate` writes clients to `src/generated/` (git-ignored); `build` / `prepare` run `db:generate` first; tsup bundles clients into `dist/`.
- Minimum Node **>=22.12**.
- Brokerage queries in `src/brokerage/prisma-repository.ts`; bookmark symbols in `src/bookmark/prisma-repository.ts`. Each driver's `sqlite-repository.ts` / `mysql-repository.ts` opens the database, implements `SchemaDriver` for `generate`, and delegates queries.
- SQLite: `@prisma/adapter-better-sqlite3` (`better-sqlite3`).
- MySQL: `@prisma/adapter-mariadb` (`mariadb`). TLS with unchecked certificate; on `ER_SERVER_SSL_DISABLED`, plain text with `allowPublicKeyRetrieval`. Connection errors use the server message. Driver `timezone` is **`Z`** (`BOOKMARK_MYSQL_CONNECTION_TIMEZONE`); not tied to `TOSS_INVEST_TIMEZONE`.
- Brokerage write transactions start with a brokerage `updated_at` update (row/database lock). Prisma `P2025` → missing brokerage; `P2021` → missing tables message.
- Table DDL and mismatch checks stay in `src/database/schema.ts`, executed via Prisma raw queries.
- **Timestamps:** stored as UTC (SQLite ISO text, MySQL `DATETIME(3)` as UTC). `brokerage show` JSON / `--json-path`: when `TOSS_INVEST_TIMEZONE` is set, localize `created-at` and `updated-at` like API output; when unset, keep `...Z`.

## Consequences

- Legacy bookmark table rename on generate: ADR 0010.
- Larger install (Prisma client, native `better-sqlite3`); schema shapes live in `schema.ts` and both Prisma files.
- SQLite on-disk timestamps may use `+00:00` suffix; instants and display rules above are unchanged.