# 0009. Run bookmark queries through Prisma ORM

- Status: Accepted
- Date: 2026-12-01
- Supersedes: the driver layer described in ADR 0008

## Context

Bookmark access had two parallel SQL implementations. This ADR uses Prisma ORM for one shared query layer while keeping ADR 0008's tables, TLS rules, UTC timestamps, and `config database generate` behavior.

## Decision

- Prisma ORM **7.10.1**, pinned in `package.json` (`@prisma/client` at runtime; `prisma` CLI dev-only).
- Models in `prisma/sqlite/schema.prisma` and `prisma/mysql/schema.prisma`. `db:generate` writes clients to `src/generated/` (git-ignored); `build` / `prepare` run `db:generate` first; tsup bundles clients into `dist/`.
- Minimum Node **>=22.12**.
- All bookmark queries in `src/bookmark/prisma-repository.ts`. `sqlite-repository.ts` and `mysql-repository.ts` open the database, implement `SchemaDriver` for `generate`, and delegate queries.
- SQLite: `@prisma/adapter-better-sqlite3` (`better-sqlite3`).
- MySQL: `@prisma/adapter-mariadb` (`mariadb`). TLS with unchecked certificate; on `ER_SERVER_SSL_DISABLED`, plain text with `allowPublicKeyRetrieval`. Connection errors use the server message. Driver `timezone` is **`Z`** (`BOOKMARK_MYSQL_CONNECTION_TIMEZONE`); not tied to `TOSS_INVEST_TIMEZONE`.
- Write transactions start with a bookmark `updated_at` update (row/database lock). Prisma `P2025` → missing bookmark; `P2021` → missing tables message.
- Table DDL and mismatch checks stay in `src/database/schema.ts`, executed via Prisma raw queries.
- **Timestamps:** stored as UTC (SQLite ISO text, MySQL `DATETIME(3)` as UTC). `bookmark show` JSON / `--json-path`: when `TOSS_INVEST_TIMEZONE` is set, localize `created-at` and `updated-at` like API output; when unset, keep `...Z`.

## Consequences

- No migration for existing bookmark databases.
- Larger install (Prisma client, native `better-sqlite3`); schema shapes live in `schema.ts` and both Prisma files.
- SQLite on-disk timestamps may use `+00:00` suffix; instants and display rules above are unchanged.