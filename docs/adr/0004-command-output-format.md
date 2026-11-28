# 0004. Print `$.result` in a format chosen by `--format`

- Status: Accepted
- Date: 2026-11-28

## Context

API commands such as `account` and `asset` return `{ "result": ... }`. People read the output in a terminal, and scripts read it from a pipe. `config`, `auth` and `check-version` print their own messages and are out of scope.

## Decision

- An API command is named after its endpoint's Rate Limits Group, in kebab case: `ACCOUNT` is `account`, `MARKET_DATA` is `market-data`, and `CONDITIONAL_ORDER_HISTORY` is `conditional-order-history`. The group is at the end of each operation's description in `spec/openapi.json`. The [Rate Limits table](https://developers.tossinvest.com/docs#heading-rate-limits) lists them all.
- An API command prints only `$.result`.
- `--json-path` selects a node of the result first, such as `$.items` or `$.items[0]`. Only `$`, `.key` and `[index]` are supported. A missing node is an error.
- `--columns a,b` keeps only those columns, in that order, in every format.
- `--format table|json|csv` picks the format. Without it, the CLI prints a table when stdout is a TTY and JSON otherwise.
- An array becomes one row per element, and an object becomes one row. Columns are the keys, in the order they first appear.
- In `table` and `csv`, a cell that holds an object or an array shows `[object]`. `json` prints the full value.
- `table` pads Hangul and CJK characters as two columns wide. `csv` quotes fields per RFC 4180.
- Options that the API takes as a header, such as the account (`X-Tossinvest-Account`), are command options like `--account`. When `--account` is omitted, `TOSS_INVEST_DEFAULT_ACCOUNT` is used, and with neither the command fails with a hint.
- A paginated API prints one page. `--cursor` and `--limit` pass through, and the next cursor is in the output (`--json-path '$.nextCursor'`).

## Consequences

- Piping to `jq` works without a flag.
- Nested data shows as `[object]` until `--json-path` selects it. For example, `asset --json-path '$.items'` lists one holding per row.

## Alternatives considered

| Option | Why not |
| --- | --- |
| Always print a table | Scripts would have to parse it. |
| Flatten nested keys (`marketValue.amount.krw`) | Wide tables with unclear columns. `--json-path` reaches nested data instead. |
| Full JSONPath library | Filters and wildcards are not needed yet. |
