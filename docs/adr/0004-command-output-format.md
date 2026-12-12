# 0004. Print `$.result` in a format chosen by `--format`

- Status: Accepted
- Date: 2026-11-28

## Context

API commands return `{ "result": ... }` for humans and scripts. `hello`, `config`, `auth`, `check-version`, `account --select-default-account`, and local `brokerage` / `bookmark` commands other than `brokerage list`, `brokerage show`, `bookmark list`, and `bookmark show` print their own messages and are out of scope. Those list/show commands use the format options below.

## Decision

- Command names match OpenAPI **Rate Limits Group** in kebab-case (from each operation’s description in `spec/openapi.json`).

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

No `market-indicator-price` command yet (`MARKET_INDICATOR_PRICE` has no operations in `spec/openapi.json`). Limits can change; each response’s `X-RateLimit-Limit` is authoritative.

- Multi-operation groups use subcommands named from the operation (kebab-case, group noun dropped where clear). Single-operation groups have no subcommand.
- Path parameters are positional arguments; query and body fields are options in kebab-case. Booleans are flags (omit = server default). Enums accept any case; send spec spelling.
- Print only `$.result`. Empty body (e.g. 204 cancel) prints nothing on stdout and `Done.` on stderr.
- `--json-path` on `result` supports `$`, `.key`, and `[index]` only.
- `--columns a,b` restricts and orders columns in every format.
- `--format table|json|csv`. Default: table on a TTY, JSON otherwise.
- Arrays → one row per element; objects → one row; column order is first-seen keys. Table/csv cells with object/array show `[object]`; `json` keeps full values.
- Table pads Hangul/CJK as two columns; csv follows RFC 4180.
- Header options such as `--account` use `TOSS_INVEST_DEFAULT_ACCOUNT` when omitted; failure hints when neither is set.
- One page per call; cursor/time/candle paging passes through (`--cursor`/`--limit`, `--until`/`--count`, `--before`/`--count`) with next keys in the result.

## Consequences

- Piping defaults to JSON without a flag.
- Nested data needs `--json-path` to surface in table/csv (e.g. `asset --json-path '$.items'`).