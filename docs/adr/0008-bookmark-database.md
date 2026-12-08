# 0008. Store local data in SQLite or MySQL

- Status: Accepted. The drivers are superseded by ADR 0009; table layout updated by ADR 0010.
- Date: 2026-11-30

## Context

Local accounts need per-item quantity, currency, and average cost; bookmarks need a symbol list; optional MySQL backing and safe concurrent updates apply to both.

## Decision

- Local account I/O goes through `AccountRepository` (`src/account/repository.ts`); bookmark symbols through `BookmarkSymbolRepository` (`src/bookmark/repository.ts`).
- `TOSS_INVEST_DATABASE`: `sqlite` (default when unset) or `mysql`; other values fail with a `config database` hint.
  - `TOSS_INVEST_SQLITE_PATH`: file path relative to cwd; default `.state-dir/toss-invest.sqlite`.
  - MySQL: `TOSS_INVEST_MYSQL_HOST` (`host` or `host:port`), `USERNAME`, `PASSWORD` (unset = empty), `DATABASE`.
- `config database [sqlite|mysql]` writes settings. `sqlite` creates the file (0600) and parent dir (0700); `mysql` saves only after a successful connection. Switching to `sqlite` leaves MySQL keys in `.env`.
- MySQL: TLS when offered, certificate not verified; plain fallback only if the server has no TLS. `allowPublicKeyRetrieval` when needed for `caching_sha2_password`.
- Schema in `src/database/schema.ts`: tables `accounts`, `account_items`, and `bookmark_symbols` (ADR 0010). Account tables: unique account `key`, item `symbol`, `deposit` / `quantity` / `average_cost` (default 0), `currency` (`USD`|`KRW`, default `USD`), UTC timestamps, `UNIQUE (account_id, symbol)`, symbol index, `ON DELETE CASCADE`. Bookmark table: unique `symbol`, UTC timestamps. MySQL: InnoDB, `utf8mb4_bin`.
- `config database generate` creates missing tables. Existing tables: compare columns (SQLite affinity / MySQL type family); report mismatches and exit 1; never alter or drop; no index/constraint checks.
- Account and bookmark commands require tables; missing tables or SQLite file → message to run `config database generate`. Only `config database sqlite` and `generate` create the SQLite file.
- Account writes run in a transaction and bump the account `updated_at` (SQLite `BEGIN IMMEDIATE`; MySQL row lock).
- Account keys 1–64 chars; names ≤255. `account show` uses ADR 0004 output. Legacy `bookmarks` / `bookmark_items` rename to `accounts` / `account_items` on generate when present (ADR 0010).

## Consequences

- Legacy `.state-dir/bookmark-*.json` files are not migrated.
- First use needs `config database generate` once.
- `TOSS_INVEST_MYSQL_PASSWORD` is plain text in `.env` (ADR 0001).