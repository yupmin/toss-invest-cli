# 0007. Keep bookmarks as saved symbol groups in `.state-dir`

- Status: Accepted; portfolio-style lists are `brokerage` ([ADR 0010](0010-account-and-bookmark-split.md)); storage in [ADR 0008](0008-bookmark-database.md) / [ADR 0009](0009-prisma-orm.md).

## Context

Users want named lists of symbols (for example IRP picks) separate from portfolios with quantity and cost.

## Decision

- Subcommands: `list`, `store`, `update`, `destroy`, `show`, `attach-item`, `detach-item` on tables `bookmark_groups` / `bookmark_group_items` (ADR 0010).
- Not the Toss app watchlist; no quantity or cost on items.