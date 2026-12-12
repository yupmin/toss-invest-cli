# 0008. Local brokerage and bookmark database

- Status: Accepted; split in [ADR 0010](0010-account-and-bookmark-split.md).

## Decision

- Local brokerage I/O through `BrokerageRepository` (`src/brokerage/repository.ts`); bookmark groups through `BookmarkRepository` (`src/bookmark/repository.ts`).
- Schema in `src/database/schema.ts`: `brokerages`, `brokerage_items`, `bookmark_groups`, `bookmark_group_items`. Brokerage tables: unique `key`, item holdings fields, UTC timestamps, `ON DELETE CASCADE`. Bookmark tables: unique group `key`, item `symbol` only, `UNIQUE (group_id, symbol)`, symbol index. MySQL: InnoDB, `utf8mb4_bin`.
- Brokerage and bookmark commands require tables; missing tables → run `config database generate`. Only `config database sqlite` and `generate` create the SQLite file.
- Legacy portfolio `bookmarks` / `bookmark_items` migrate to brokerages on generate when the `deposit` column is present (ADR 0010).