# 0007. Keep bookmarks as a saved symbol list in `.state-dir`

- Status: Accepted; portfolio-style lists moved to `account` ([ADR 0010](0010-account-and-bookmark-split.md)); storage in [ADR 0008](0008-bookmark-database.md) / [ADR 0009](0009-prisma-orm.md).
- Date: 2026-11-29

## Context

Users want a simple saved list of stock codes locally beside other per-directory state (ADR 0001). The Open API has no watchlist.

## Decision

- Subcommands: `list`, `add`, `remove` (table `bookmark_symbols`; ADR 0010).
- `add` validates with `GET /api/v1/stocks` (up to 200 symbols per request), skips unknown codes with a warning, and skips already-saved codes with a warning.
- `remove` warns and skips codes not in the list; exit 0.
- Symbols: uppercase stock codes matching `/^[A-Z0-9.-]+$/`.

## Consequences

- The list is per CLI root, like other configuration.
- Named portfolios with holdings use `account` (ADR 0010).