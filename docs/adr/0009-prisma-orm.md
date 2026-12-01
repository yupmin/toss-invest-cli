# 0009. Run bookmark queries through Prisma ORM

- Status: Accepted
- Date: 2026-12-01
- Supersedes: the driver choices of ADR 0008 (`node:sqlite`, `mysql2`)

## Context

ADR 0008 implemented bookmark storage twice: SQLite SQL on `node:sqlite` and MySQL SQL on `mysql2`, roughly 250 lines per driver. The tables, TLS rules, UTC timestamps and `config database generate` behavior must stay the same. This ADR replaces the dual SQL with one query layer on Prisma ORM 7.10.1 and accepts the dependency and tooling costs ADR 0008 already listed for Prisma.

## Decision

### Prisma and build

- Prisma ORM **7.10.1**, pinned exactly in `package.json`: `@prisma/client` at runtime, `prisma` CLI as a dev dependency only.
- Two schemas describe the same models (a schema file names one `provider`):
  - `prisma/sqlite/schema.prisma`
  - `prisma/mysql/schema.prisma` — MySQL column types from ADR 0008 (`BIGINT UNSIGNED`, `VARCHAR`, `DOUBLE`, `DATETIME(3)`, `ENUM`).
- `npm run db:generate` generates a client into `src/generated/` for each schema (git-ignored). `npm run build`, and therefore `npm prepare`, runs `db:generate` first; tsup bundles the generated clients into `dist/` for the published package.
- Supported Node: `engines.node` is `>=22.12`, Prisma 7's minimum. CI exercises Node 22, 24 and 26.

### One repository for queries

- `src/bookmark/prisma-repository.ts` holds every bookmark query and runs against either generated client. `src/bookmark/sqlite-repository.ts` and `src/bookmark/mysql-repository.ts` only open the database, implement `SchemaDriver` for `config database generate`, and delegate queries to `prismaRepository`.
- The MySQL client is cast to the SQLite client's type. Id types differ (`BigInt` vs `int`); the repository passes ids through without reading them.

### SQLite driver

- `@prisma/adapter-better-sqlite3` with `better-sqlite3`, replacing `node:sqlite`.
- `src/cli.ts` no longer filters the `node:sqlite` ExperimentalWarning; tsup no longer preserves the `node:` import prefix. Only `node:sqlite` needed either.

### MySQL driver

- `@prisma/adapter-mariadb` with the `mariadb` package, replacing `mysql2`.
- **TLS (unchanged from ADR 0008):** connect with TLS and `rejectUnauthorized: false`. On `ER_SERVER_SSL_DISABLED`, probe again in plain text with `allowPublicKeyRetrieval: true` (for `caching_sha2_password` without TLS). Other connection errors surface the server's `sqlMessage`, not the driver's `(conn:…, no:…)` prefix.
- **Storage timezone:** the mariadb connection uses `timezone: 'Z'` (`BOOKMARK_MYSQL_CONNECTION_TIMEZONE` in `src/database/bookmark-timezone.ts`). Bookmark `created_at` and `updated_at` are UTC instants in the database (ADR 0008). This is not configurable and does not use `TOSS_INVEST_TIMEZONE`.

### Writes, errors and schema generation

- Each write transaction starts by updating the bookmark's `updated_at`, which locks the bookmark row (MySQL) or the SQLite database for the transaction — replacing `BEGIN IMMEDIATE` and `SELECT ... FOR UPDATE` from ADR 0008.
- Prisma `P2025` becomes `Bookmark <key> does not exist`; `P2021` becomes the missing-tables message for `config database generate`.
- `config database generate` is unchanged in behavior: `src/database/schema.ts` still defines tables and mismatch reports; DDL and introspection run through the Prisma client's raw queries. The `prisma` CLI does not ship with the installed package.

### Bookmark timestamps: storage vs display

- **Storage:** SQLite keeps ISO 8601 UTC text; MySQL keeps `DATETIME(3)` interpreted as UTC via the driver. Repository code exposes timestamps as `Date#toISOString()` (`...Z`).
- **Display:** `TOSS_INVEST_TIMEZONE` (ADR 0005) does not affect the drivers or stored values. `loadBookmarkOutputTimeZone` reads the same variable for `bookmark show` only:
  - **Unset:** JSON and `--json-path` output keep `created-at` and `updated-at` as `...Z`.
  - **Set:** those fields are rewritten with `localizeDateTimes` in the same `YYYY-MM-DDTHH:mm:ss[.sss]±HH:MM` form as API output. Table and CSV formats list items only and never include those timestamps.

## Consequences

- Existing SQLite files and MySQL tables from ADR 0008 need no migration.
- New SQLite rows may store timestamps as `...+00:00` instead of `...Z` in the file; the instant is the same, and display rules above still apply at the command layer.
- Concurrent SQLite writes from multiple processes retry on lock (`better-sqlite3`) instead of failing immediately (`node:sqlite`).
- Installed dependency size grows from about 6.5 MB to about 96 MB, mostly `@prisma/client` and `better-sqlite3`. `better-sqlite3` is a native module with an install script; npm may warn or require `--allow-scripts=better-sqlite3` if install scripts are restricted.
- Table layout is described in three places: `schema.ts` and both Prisma schemas. Column changes must edit all three; tests and `generate` on a fresh database catch drift only when a query touches the changed column.

## Alternatives considered

| Option | Why not |
| --- | --- |
| Keep two SQL repositories | Duplicated queries this ADR removes. |
| A custom `node:sqlite` Prisma adapter | Maintenance against Prisma's adapter API across releases. |
| `@prisma/adapter-libsql` for SQLite | Native module, larger than `better-sqlite3`. |
| `prisma migrate` / `db push` for tables | `prisma` CLI does not ship with the installed CLI; would drop `generate`'s mismatch report (ADR 0008 reports, does not alter). |
| Use `TOSS_INVEST_TIMEZONE` for the mariadb driver | Would reinterpret stored UTC `DATETIME` values in the user's display zone and break parity with SQLite and existing rows. |