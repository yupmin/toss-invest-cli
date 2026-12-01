# 0009. Run bookmark queries through Prisma ORM

- Status: Accepted
- Date: 2026-12-01
- Supersedes: the driver choices of ADR 0008 (`node:sqlite`, `mysql2`)

## Context

ADR 0008 wrote every bookmark query twice, once in SQLite SQL on `node:sqlite` and once in MySQL SQL on `mysql2`, about 250 lines each. The project now wants one copy of the queries on Prisma ORM. ADR 0008 listed Prisma as an alternative and named its costs. This ADR accepts them.

## Decision

- Prisma ORM 7.10.1, pinned exactly: `@prisma/client` and `prisma` (dev only).
- Two Prisma schemas describe the same two tables, because a schema names one `provider`:
  - `prisma/sqlite/schema.prisma`
  - `prisma/mysql/schema.prisma`, which adds the MySQL column types of ADR 0008 (`BIGINT UNSIGNED`, `VARCHAR(64)`, `DOUBLE`, `DATETIME(3)`, `ENUM`).

  `npm run db:generate` writes a client for each into `src/generated/` (git-ignored). `npm run build`, and so `prepare`, runs it first, and tsup bundles both clients into `dist/`.
- One repository, `src/bookmark/prisma-repository.ts`, holds every query and runs against either client. The MySQL client is cast to the SQLite client's type. The two differ only in the id type (`BigInt` in MySQL), and the repository passes ids along without reading them.
- Drivers, through Prisma 7's driver adapters:
  - SQLite: `@prisma/adapter-better-sqlite3`, in place of `node:sqlite`.
  - MySQL: `@prisma/adapter-mariadb` and the `mariadb` driver, in place of `mysql2`. The TLS rule of ADR 0008 stays: try TLS without checking the certificate, and fall back to plain text with `allowPublicKeyRetrieval` only when the server has no TLS (`ER_SERVER_SSL_DISABLED`). A failed connection reports the server's message without the driver's `(conn:…, no:…)` prefix. The mariadb `timezone` option is fixed at `Z` in `src/database/bookmark-timezone.ts`. Bookmark timestamps are stored as UTC (ADR 0008). `TOSS_INVEST_TIMEZONE` (ADR 0005) does not change storage. `bookmark show` localizes `created-at` and `updated-at` in JSON (and json-path) when that variable is set; when unset, those fields stay as repository UTC (`...Z`), unchanged from before this ADR.
- Each write transaction starts by setting the bookmark's `updated_at`. That update locks the bookmark row in MySQL and takes SQLite's write lock, so it replaces `BEGIN IMMEDIATE` and `SELECT ... FOR UPDATE`. A missing key surfaces as Prisma `P2025` and becomes `Bookmark <key> does not exist`. A missing table surfaces as `P2021` and becomes the `config database generate` message.
- `config database generate` is unchanged. `src/database/schema.ts` still defines the tables, creates the missing ones and reports column mismatches. It now sends its SQL through the Prisma client's raw queries, because the `prisma` CLI that would otherwise create tables is a dev dependency and does not ship with the CLI.

## Consequences

- Tables and files made under ADR 0008 work as they are, with no migration. This was checked by running one sequence of operations through the old and the new code on SQLite and on MySQL 8.4 and comparing the results.
- SQLite timestamps written from now on read `2026-12-01T01:49:10.923+00:00` instead of `...Z`. Both parse to the same instant, and commands print `...Z` as before.
- Concurrent SQLite writes from several processes now wait for each other. `better-sqlite3` waits up to 5 seconds for a lock, where `node:sqlite` failed at once with `database is locked`. In a test with three processes writing 20 times each, main lost 48 of 60 writes and this design lost none.
- `src/cli.ts` no longer hides the `node:sqlite` ExperimentalWarning, and tsup no longer keeps the `node:` prefix. Only `node:sqlite` needed either.
- The supported Node range is now `>=22.12`, Prisma 7's minimum.
- `better-sqlite3` is a native module. It downloads a prebuilt binary in its install script, or builds one, and npm 11 warns that it runs an install script. If a future npm blocks install scripts by default, SQLite bookmarks need `--allow-scripts=better-sqlite3`.
- The installed package grows from about 6.5 MB of dependencies to about 96 MB, mostly `@prisma/client` (71 MB) and `better-sqlite3` (12 MB).
- The tables are now described in three places: the two Prisma schemas and `schema.ts`. A column change edits all three. The bookmark tests and `generate` on a fresh database catch a mismatch between them only when a query touches the changed column.

## Alternatives considered

| Option | Why not |
| --- | --- |
| A `node:sqlite` driver adapter of our own | It would keep the dependency-free SQLite driver, but it means maintaining code against Prisma's adapter interface, which changes between minor versions. |
| `@prisma/adapter-libsql` for SQLite | Also a native module, and larger than `better-sqlite3`. |
| Let `prisma migrate` or `db push` create the tables | The `prisma` CLI does not ship with the installed CLI, and it would replace `generate`'s mismatch report with migrations that alter tables. ADR 0008 chose to report and not alter. |
| Keep the two SQL repositories | They are what this ADR replaces. |
| Use `TOSS_INVEST_TIMEZONE` for the MySQL driver | The driver would read and write `DATETIME` in the user's display zone and shift values already stored as UTC. |
