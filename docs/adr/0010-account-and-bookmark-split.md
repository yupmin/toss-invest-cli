# 0010. Account API, local brokerages, and bookmark groups

- Status: Accepted

## Decision

- **`account`**: Open API account listing and `--select-default-account` (unchanged from main).
- **`brokerage`**: Named local portfolios with holdings (`list`, `store`, `update`, `destroy`, `show`, `attach-item`, `update-item`, `detach-item`). Tables `brokerages` / `brokerage_items`.
- **`bookmark`**: Named symbol groups without holdings (`list`, `store`, `update`, `destroy`, `show`, `attach-item`, `detach-item`). `update` changes only `--name`. Tables `bookmark_groups` / `bookmark_group_items` — not `bookmarks` / `bookmark_items`, so legacy portfolio detection stays unambiguous.
- **Migration on `config database generate`:** When `brokerages` is missing and legacy portfolio tables exist (`bookmarks` / `bookmark_items` or `accounts` / `account_items`, identified by a `deposit` column), rename to `brokerages` / `brokerage_items` (`bookmark_id` or `account_id` → `brokerage_id`).
- **Symbol checks:** `bookmark attach-item`, `brokerage attach-item`, and `brokerage store` / `update` with `--items` call the stocks API unless `--force` is set; then only the symbol format is validated (case normalized as usual).