# toss-invest-cli

TypeScript CLI for the Toss Securities Open API.

## Commands (high level)

- **`account`** — list brokerage accounts from the Open API; `--select-default-account` saves `TOSS_INVEST_DEFAULT_ACCOUNT`.
- **`brokerage`** — local named portfolios in SQLite/MySQL: `list`, `store`, `update`, `destroy`, `show`, `attach-item`, `update-item`, `detach-item`.
- **`bookmark`** — named symbol groups (no holdings): `list`, `store`, `update`, `destroy`, `show`, `attach-item`, `detach-item`. Use `--force` on `attach-item` to skip the stocks API lookup.
- **`config database`** / **`config database generate`** — configure SQLite or MySQL and create tables (`brokerages`, `brokerage_items`, `bookmark_groups`, `bookmark_group_items`). Legacy portfolio `bookmarks` / `bookmark_items` (or `accounts` / `account_items`, when they include `deposit`) rename to `brokerages` / `brokerage_items` on generate.

Trading commands (`asset`, `order`, …) use `-a, --account <seq>` or the default from `account`.

## Development

```sh
npm install
npm run db:generate
npm test
npm run lint
npm run typecheck
```

See `docs/adr/` and `skills/toss-invest-cli/` for behavior details.