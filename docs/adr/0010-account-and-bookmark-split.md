# 0010. Local brokerages and a slim bookmark symbol list

- Status: Accepted
- Date: 2026-12-08

## Context

Users need named local portfolios (deposit, holdings per symbol) and a separate simple saved-symbol list. The existing Open API `account` command must stay unchanged.

## Decision

- **`account`**: unchanged — lists brokerage accounts from the Open API; `--select-default-account` sets `TOSS_INVEST_DEFAULT_ACCOUNT` (ADR 0004 rate-limit group `ACCOUNT`).
- **`brokerage`** (local): subcommands `list`, `store`, `update`, `destroy`, `show`, `attach-item`, `update-item`, `detach-item`. Tables `brokerages` and `brokerage_items`. `brokerage show` JSON uses `loadBrokerageOutputTimeZone` like ADR 0005 / 0009.
- **`bookmark`**: `list`, `add`, `remove`; table `bookmark_symbols`.
- **Migration on `config database generate`:** legacy `bookmarks` / `bookmark_items` → `brokerages` / `brokerage_items` (column `bookmark_id` → `brokerage_id`). If an intermediate `accounts` / `account_items` layout exists, rename to `brokerages` / `brokerage_items` the same way.
- **Config/env:** same database env keys as ADR 0008; no new variables.

## Consequences

- Upgrading users run `generate` once; portfolio data is preserved via table rename.
- `bookmark_symbols` starts empty after upgrade; users re-add with `bookmark add`.
- Local portfolio and symbol data share one database and one generate path (`src/brokerage/` runs full schema generation).