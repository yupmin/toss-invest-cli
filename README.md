# toss-invest-cli

TypeScript CLI for the Toss Securities Open API.

## Commands (high level)

- **`account`** — list brokerage accounts from the Open API; `--select-default-account` saves `TOSS_INVEST_DEFAULT_ACCOUNT`.
- **`brokerage`** — local named portfolios in SQLite/MySQL: `list`, `store`, `update`, `destroy`, `show`, `attach-item`, `update-item`, `detach-item`.
- **`bookmark`** — simple saved symbol list: `list`, `add`, `remove`.
- **`config database`** / **`config database generate`** — configure SQLite or MySQL and create tables (`brokerages`, `brokerage_items`, `bookmark_symbols`). Legacy `bookmarks` / `bookmark_items` (or intermediate `accounts` / `account_items`) are renamed on generate.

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