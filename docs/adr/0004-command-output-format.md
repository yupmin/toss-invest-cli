# 0004. Print `$.result` in a format chosen by `--format`

- Status: Accepted
- Date: 2026-11-28

## Context

API commands such as `account` and `asset` return `{ "result": ... }`. People read the output in a terminal, and scripts read it from a pipe. `hello`, `config`, `auth`, `check-version`, `account --select-default-account` and every `bookmark` subcommand except `bookmark list` print their own messages and are out of scope. `bookmark list` calls no API, but it prints with the format options below (ADR 0007).

## Decision

- An API command is named after its endpoint's Rate Limits Group, in kebab case: `ACCOUNT` is `account`, `MARKET_DATA` is `market-data`, and `CONDITIONAL_ORDER_HISTORY` is `conditional-order-history`. The group is at the end of each operation's description in `spec/openapi.json`. The [Rate Limits table](https://developers.tossinvest.com/docs#heading-rate-limits) lists them all.

| Rate Limits Group | Command | Requests per second |
| --- | --- | --- |
| `AUTH` | `auth` | 5 |
| `ACCOUNT` | `account` | 1 |
| `ASSET` | `asset` | 5 |
| `TRANSACTION` | `transaction` | 5 |
| `STOCK` | `stock` | 5 |
| `STOCK_ALL` | `stock-all` | 1 |
| `STOCK_TRADING_TREND` | `stock-trading-trend` | 10 |
| `MARKET_INFO` | `market-info` | 3 |
| `MARKET_DATA` | `market-data` | 15 |
| `MARKET_DATA_CHART` | `market-data-chart` | 20 |
| `RANKING` | `ranking` | 5 |
| `MARKET_INDICATOR_PRICE` | `market-indicator-price` | 10 |
| `MARKET_INDICATOR` | `market-indicator` | 10 |
| `MARKET_INDICATOR_CHART` | `market-indicator-chart` | 5 |
| `SECTOR` | `sector` | 5 |
| `SECTOR_RANKING` | `sector-ranking` | 5 |
| `ORDER` | `order` | 10 (09:00-09:10 KST: 10) |
| `ORDER_HISTORY` | `order-history` | 5 |
| `ORDER_INFO` | `order-info` | 6 (09:00-09:10 KST: 3) |
| `CONDITIONAL_ORDER` | `conditional-order` | 5 |
| `CONDITIONAL_ORDER_HISTORY` | `conditional-order-history` | 10 |

The limits can change without notice. `X-RateLimit-Limit` in each response has the current one. No operation in `spec/openapi.json` belongs to `MARKET_INDICATOR_PRICE` yet, so `market-indicator-price` does not exist. `GET /api/v1/market-indicators/prices` is in `MARKET_INDICATOR`.

- A group with more than one API has one subcommand per API, named after the operation in kebab case without the group's noun: `order create|modify|cancel`, `order-history list|get`, `order-info buying-power|sellable-quantity|commissions`, `conditional-order create|modify|cancel`, `conditional-order-history list|get`, `stock get|warnings`, `stock-trading-trend credit-trades|investor-trading|program-trades|securities-lending|short-selling`, `market-info exchange-rate|kr-calendar|us-calendar`, `market-data orderbook|price-limit|prices|trades`, `ranking stocks|investor-trading`, `market-indicator investor-trading|prices` and `sector list|get|etfs|stocks`. When the operation name is only the group's noun, as with `getStocks` and `getRankings`, the subcommand is `get` or what it ranks (`stocks`). A group with one API, such as `stock-all`, `market-data-chart`, `market-indicator-chart` and `sector-ranking`, has no subcommand.
- A path parameter, such as `orderId`, is a positional argument. Query parameters and body fields are options, named after the field in kebab case where that is clear: `orderType` is `--order-type` and `expireDate` is `--expire-date`. `exchange-rate` shortens `baseCurrency` and `quoteCurrency` to `--base` and `--quote`. A boolean query is a flag: `--exclude-investment-caution`, `--no-adjusted`, and `--common-share` or `--no-common-share`. Without the flag, the CLI leaves the parameter out and the server default applies.
- Enum values are accepted in any case and sent as the spec spells them: `--duration REALTIME` sends `realtime`.

- An API command prints only `$.result`. A response with no body, such as the 204 of `conditional-order cancel`, prints nothing to stdout and `Done.` to stderr.
- `--json-path` selects a node of the result first, such as `$.items` or `$.items[0]`. Only `$`, `.key` and `[index]` are supported. A missing node is an error.
- `--columns a,b` keeps only those columns, in that order, in every format.
- `--format table|json|csv` picks the format. Without it, the CLI prints a table when stdout is a TTY and JSON otherwise.
- An array becomes one row per element, and an object becomes one row. Columns are the keys, in the order they first appear.
- In `table` and `csv`, a cell that holds an object or an array shows `[object]`. `json` prints the full value.
- `table` pads Hangul and CJK characters as two columns wide. `csv` quotes fields per RFC 4180.
- Options that the API takes as a header, such as the account (`X-Tossinvest-Account`), are command options like `--account`. When `--account` is omitted, `TOSS_INVEST_DEFAULT_ACCOUNT` is used, and with neither the command fails with a hint.
- A paginated API prints one page. Its paging parameters pass through as options, and the next page's key is in the output.
  - Cursor pages: `--cursor` and `--limit`, next key `$.nextCursor`.
  - Time-series pages (`stock-trading-trend`, `market-indicator investor-trading`): `--until` and `--count`, next key `$.nextUntil`.
  - Candles (`market-data-chart`, `market-indicator-chart`): `--before` and `--count`, next key `$.nextBefore`.

## Consequences

- Piping to `jq` works without a flag.
- Nested data shows as `[object]` until `--json-path` selects it. For example, `asset --json-path '$.items'` lists one holding per row.

## Alternatives considered

| Option | Why not |
| --- | --- |
| Always print a table | Scripts would have to parse it. |
| Flatten nested keys (`marketValue.amount.krw`) | Wide tables with unclear columns. `--json-path` reaches nested data instead. |
| Full JSONPath library | Filters and wildcards are not needed yet. |
