# 0008. Store bookmarks in SQLite or MySQL

- Status: Accepted. The drivers are superseded by ADR 0009.
- Date: 2026-11-30

## Context

Bookmarks need per-item quantity, currency, and average cost, optional MySQL backing, and safe concurrent updates.

## Decision

- All bookmark I/O goes through `BookmarkRepository` (`src/bookmark/repository.ts`).
- `TOSS_INVEST_DATABASE`: `sqlite` (default when unset) or `mysql`; other values fail with a `config database` hint.
  - `TOSS_INVEST_SQLITE_PATH`: file path relative to cwd; default `.state-dir/toss-invest.sqlite`.
  - MySQL: `TOSS_INVEST_MYSQL_HOST` (`host` or `host:port`), `USERNAME`, `PASSWORD` (unset = empty), `DATABASE`.
- `config database [sqlite|mysql]` writes settings. `sqlite` creates the file (0600) and parent dir (0700); `mysql` saves only after a successful connection. Switching to `sqlite` leaves MySQL keys in `.env`.
- MySQL: TLS when offered, certificate not verified; plain fallback only if the server has no TLS. `allowPublicKeyRetrieval` when needed for `caching_sha2_password`.
- Schema in `src/database/schema.ts`: tables `bookmarks` and `bookmark_items` with ids, unique bookmark `key`, item `symbol`, `deposit` / `quantity` / `average_cost` (default 0), `currency` (`USD`|`KRW`, default `USD`), UTC `created_at` / `updated_at`, `UNIQUE (bookmark_id, symbol)`, symbol index, `ON DELETE CASCADE`. MySQL: InnoDB, `utf8mb4_bin`.
- `config database generate` creates missing tables. Existing tables: compare columns (SQLite affinity / MySQL type family); report mismatches and exit 1; never alter or drop; no index/constraint checks.
- Bookmark commands require tables; missing tables or SQLite file → message to run `config database generate`. Only `config database sqlite` and `generate` create the SQLite file.
- Writes run in a transaction and bump the bookmark `updated_at` (SQLite `BEGIN IMMEDIATE`; MySQL row lock).
- Keys 1–64 chars; names ≤255. `show` uses ADR 0004 output (JSON default without TTY includes `created-at` / `updated-at` and item fields). `attach-item` / `update-item` accept `--quantity`, `--average-cost`, `--currency` for adds/updates. `update --items` preserves fields and order for kept codes. `store --items` / `update --items ""` skip stock API when the list is empty.

## Consequences

- Legacy `.state-dir/bookmark-*.json` files are not migrated.
- First bookmark use needs `config database generate` once.
- `TOSS_INVEST_MYSQL_PASSWORD` is plain text in `.env` (ADR 0001).