# 0010. Local accounts and a slim bookmark symbol list

- Status: Accepted
- Date: 2026-12-08

## Context

Users need named local portfolios (deposit, holdings per symbol) and a separate simple saved-symbol list. The Open API brokerage account list must keep a distinct command name.

## Decision

- **`account`** (local): same subcommands as the former full bookmark feature — `list`, `store`, `update`, `destroy`, `show`, `attach-item`, `update-item`, `detach-item`. Storage tables `accounts` and `account_items` (same columns and rules as ADR 0008, renamed). `account show` JSON follows ADR 0005 / ADR 0009 timestamp display via `loadAccountOutputTimeZone`.
- **`bookmark`**: one global saved-symbol list — `list`, `add`, `remove`. Table `bookmark_symbols` (`symbol` unique, UTC `created_at` / `updated_at`). `add` validates with the stocks API like former `attach-item` (skip unknown codes with warnings).
- **`brokerage`**: lists Open API accounts (`GET /api/v1/accounts`); `--select-default-account` writes `TOSS_INVEST_DEFAULT_ACCOUNT`. Rate-limit group `ACCOUNT` maps to this command (ADR 0004).
- **Migration**: on `config database generate`, when legacy `bookmarks` / `bookmark_items` exist and `accounts` does not, rename tables in place (SQLite `ALTER TABLE` / `RENAME COLUMN`; MySQL `RENAME TABLE` + column rename). Existing row data is kept. New `bookmark_symbols` starts empty; users rebuild the symbol list if needed.
- **Config**: same `TOSS_INVEST_DATABASE` / SQLite / MySQL keys as ADR 0008; hints refer to “database tables” rather than bookmark-only wording.

## Consequences

- Upgrading users run `config database generate` once; legacy bookmark portfolio data becomes local accounts automatically when old table names are present.
- The slim bookmark list does not inherit old multi-list data; only explicitly saved symbols appear after upgrade.
- Two Prisma models share one database file and one generate path (`src/account/` repositories run full schema generation).