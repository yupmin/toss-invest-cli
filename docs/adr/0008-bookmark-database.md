# 0008. Store bookmarks in SQLite or MySQL

- Status: Accepted. The drivers are superseded by ADR 0009.
- Date: 2026-11-30

## Context

ADR 0007 kept each bookmark as a JSON file in `.state-dir`. Users now want to record a quantity, a currency and an average cost for each stock in a bookmark, and some want their bookmarks in a MySQL server they already run. The files also had no lock, so two commands that changed one bookmark at once could lose a change.

## Decision

- Bookmark commands read and write only through one `BookmarkRepository` interface (`src/bookmark/repository.ts`). It has two implementations:
  - SQLite, on Node's built-in `node:sqlite`, which needs no native module.
  - MySQL, on `mysql2`.

  Each driver is loaded only when a bookmark or database command runs.
- `TOSS_INVEST_DATABASE` in `./.env` selects the driver: `sqlite` (the default when unset) or `mysql`. Any other value fails with a message that names `config database`.

  | Variable | Used by | Value |
  | --- | --- | --- |
  | `TOSS_INVEST_SQLITE_PATH` | sqlite | the database file, relative to the working directory; default `.state-dir/toss-invest.sqlite` |
  | `TOSS_INVEST_MYSQL_HOST` | mysql | `host` or `host:port` |
  | `TOSS_INVEST_MYSQL_USERNAME` | mysql | user name |
  | `TOSS_INVEST_MYSQL_PASSWORD` | mysql | password; unset means an empty password |
  | `TOSS_INVEST_MYSQL_DATABASE` | mysql | database (schema) name |

- `config database [sqlite|mysql]` writes these variables. The default is `sqlite`.
  - `sqlite` opens or creates the file and saves `TOSS_INVEST_DATABASE` and `TOSS_INVEST_SQLITE_PATH`. `--path` chooses another file. A new file gets mode `0600`, and its folder is created with mode `0700`.
  - `mysql` prompts for host, user name, password and database. The password is masked. The command then connects, and it saves the settings only if the connection works. Otherwise it prints `Cannot connect to <database>: <reason>. Nothing was saved.` and exits 1.
  - Switching back to `sqlite` leaves the MySQL variables in `.env`.
- The MySQL connection uses TLS when the server offers it and does not check the certificate. This is the `mysql` client's default `ssl-mode=PREFERRED`. It falls back to a plain connection only when the server has no TLS. On that connection MySQL 8's default `caching_sha2_password` needs the server's RSA public key for the first login after the server restarts, so the CLI sets mysql2's `allowPublicKeyRetrieval` and fetches the key without checking it. A machine in the middle could swap the key, the same risk the unchecked certificate already accepts.
- The schema is defined once, in `src/database/schema.ts`, as a list of logical columns. Each driver maps those columns to its own types.

  `bookmarks`

  | Column | SQLite | MySQL |
  | --- | --- | --- |
  | `id` | `INTEGER PRIMARY KEY AUTOINCREMENT` | `BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY` |
  | `key` (unique) | `TEXT` | `VARCHAR(64)` |
  | `name` | `TEXT` | `VARCHAR(255)` |
  | `deposit` (default `0`) | `REAL` | `DOUBLE` |
  | `currency` (default `'USD'`) | `TEXT CHECK (... IN ('USD', 'KRW'))` | `ENUM('USD', 'KRW')` |
  | `created_at`, `updated_at` | `TEXT` (ISO 8601, UTC) | `DATETIME(3)` (UTC) |

  `bookmark_items`

  | Column | SQLite | MySQL |
  | --- | --- | --- |
  | `id` | as above | as above |
  | `bookmark_id` | `INTEGER` | `BIGINT UNSIGNED` |
  | `symbol` | `TEXT` | `VARCHAR(32)` |
  | `quantity`, `average_cost` (default `0`) | `REAL` | `DOUBLE` |
  | `currency` (default `'USD'`) | `TEXT CHECK (... IN ('USD', 'KRW'))` | `ENUM('USD', 'KRW')` |
  | `created_at`, `updated_at` | as above | as above |

  `bookmark_items` has `UNIQUE (bookmark_id, symbol)`, an index on `symbol`, and a foreign key to `bookmarks` with `ON DELETE CASCADE`. Every column is `NOT NULL`. An item added without a field gets that column's default, which the database fills in, so the default is written only in the schema. MySQL tables use InnoDB and `utf8mb4_bin`, so keys and symbols compare case-sensitively, as they do in SQLite.
- `config database generate` creates the tables that do not exist.
  - For a table that exists, it compares the columns with the schema. SQLite compares type affinity, and MySQL compares the type family (any integer, string or floating-point type). It reports every missing column, wrong type, column that allows `NULL`, wrong default and extra column, then exits 1 with `<n> column mismatch(es). Fix those columns or drop the tables, then run generate again.`
  - It never alters or drops a table, so running it again changes nothing.
  - It does not check indexes or constraints.
- A bookmark command that finds no tables fails with `The bookmark tables do not exist. Run \`toss-invest-cli config database generate\` first.` Commands never create tables on their own. A bookmark command also never creates the SQLite file or its folder: a missing file fails with the same message. Only `config database sqlite` and `config database generate` create them.
- Every write runs in a transaction and sets the bookmark's `updated_at`. SQLite uses `BEGIN IMMEDIATE`, and MySQL locks the bookmark row with `SELECT ... FOR UPDATE`. Two concurrent changes no longer lose one of them.
- Command changes from ADR 0007:
  - A key is 1 to 64 letters, digits, `_` and `-`, and a name is at most 255 characters.
  - `show <key>` takes the output options of ADR 0004.
    - JSON, the default without a terminal, prints `key`, `name`, `created-at`, `updated-at` and `items`, where each item is `{symbol, quantity, currency, average-cost}`. Any `--json-path` reads from this object.
    - A table prints `Name: <name>` and then the items.
    - CSV prints only the items.
  - `attach-item <key> <symbols>` takes `--quantity`, `--average-cost` (each a plain decimal such as `10` or `1.5`, no sign or exponent) and `--currency` (`USD` or `KRW`, in any case). Each option applies to every code it adds.
  - `update-item <key> <symbols>` sets those fields on codes that are already in the bookmark. It needs at least one option. When any code is not in the bookmark, it exits 1 with `Not in bookmark <key>: <symbols>. Bookmark <key> was not changed.`
  - `update --items` keeps the fields and the position of the codes that stay. It removes the dropped codes and appends the new ones. Items are listed in the order they were added.
  - `store --items` and `update --items` check codes with the stocks API only when the list is not empty, so `store <key>` and `update --items ""` work without credentials.
  - `destroy` deletes the bookmark's items with it, through the cascade.

## Consequences

- Bookmarks in `.state-dir/bookmark-*.json` from ADR 0007 are not read or migrated. A user recreates them with `store` and `attach-item`.
- A new setup needs `config database generate` once before the first bookmark command, even with the default SQLite file.
- `TOSS_INVEST_MYSQL_PASSWORD` sits in plain text in `.env`, mode `0600`, beside the client secret (ADR 0001).
- Node 22 prints an ExperimentalWarning when `node:sqlite` loads. The entry point `src/cli.ts` drops ExperimentalWarnings that mention SQLite, so the line does not mix into command output. Every other warning still prints. Node 24 and later do not print it.
- Adding a database means one more repository file with its own type map. The commands and the schema list stay as they are.

## Alternatives considered

| Option | Why not |
| --- | --- |
| Keep the JSON files and add fields | Concurrent writes still race, and MySQL users still cannot share bookmarks. |
| Prisma ORM | A Prisma schema names one `provider`, so SQLite and MySQL would need two schemas and two generated clients. Prisma 7 also needs a driver adapter: for SQLite that is `better-sqlite3` or libSQL, both native modules, in place of the built-in `node:sqlite`. Schema checks and changes go through the `prisma` CLI, which the installed CLI does not ship, and `@prisma/client` alone unpacks to about 74 MB. The query code it would replace is about 250 lines per driver. |
| A query builder such as Kysely | It would let both drivers share one copy of the queries, but it adds a dependency and a `node:sqlite` dialect of our own. Worth revisiting if a third database is added. |
| Create the tables on first use | A read command would change the schema of a shared MySQL database without being asked. |
| Let `generate` alter columns that differ | Changing a column's type can lose data. Reporting the difference leaves the decision to the user. |
| `better-sqlite3` instead of `node:sqlite` | It is a native module that has to build or download a binary on every Node version and platform in CI. |
