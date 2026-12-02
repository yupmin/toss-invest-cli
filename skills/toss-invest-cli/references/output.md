# Reading output

## Contents

- [Output contract](#output-contract)
- [Examples](#examples)
- [Formats](#formats)
- [Candle charts](#candle-charts)
- [Symbols](#symbols)
- [Dates and times](#dates-and-times)
- [Pagination](#pagination)
- [Retries](#retries)

## Output contract

- An API command prints only the response's `result` on stdout. Messages go to stderr: `Done.` for a response with no body (nothing on stdout), warnings, and errors as one line: `Error: <message> (code: <code>, status: <status>, requestId: <id>)` for an API error (a network error has `code: network-error` and no status), and `Error: <message>` for anything else. Without a terminal, which is how you run it, the default format is JSON, the best input for answering a question. Read the fields that are actually in the response rather than assuming a shape, and do not invent field names. `spec/openapi.json` in the project folder describes every field.
- Every response is a REST snapshot taken when the command ran. Nothing streams or refreshes. When you answer, say when the data was fetched (the current time in the CLI's time zone, see [Dates and times](#dates-and-times)), and give the response's own timestamps as returned. Run the command again when the user wants newer data; do not poll in a loop.
- Account-scoped commands use `-a, --account <seq>`, or `TOSS_INVEST_DEFAULT_ACCOUNT` when it is omitted; with neither they fail with a hint. `accountSeq` comes from `account`; it is not the account number. Responses do not say which account they cover: `toss-invest-cli config show` prints the default `accountSeq` without calling the API, so use it when you need to name the account. `account` prints full account numbers (`accountNo`); when you only need the list of accounts, leave them out with `toss-invest-cli account --columns accountSeq,accountType`. A question about one account is answered from the default account unless the user names another; say which account the answer covers.

## Examples

```sh
toss-invest-cli account --columns accountSeq,accountType
toss-invest-cli asset --account 3 --symbol 005930
toss-invest-cli market-data prices --symbols 005930,AAPL
toss-invest-cli transaction --types DIVIDEND --from 2026-01-01 --to 2026-06-30
toss-invest-cli transaction --types BUY,SELL --from 2026-06-01 --limit 100
toss-invest-cli market-info exchange-rate --base USD --quote KRW
```

- `-t, --types` takes one or more comma-separated types (`BUY`, `SELL`, `SECURITIES_TRANSFER_IN`, `SECURITIES_TRANSFER_OUT`, `DEPOSIT`, `WITHDRAWAL`, `EXCHANGE_IN`, `EXCHANGE_OUT`, `DIVIDEND`, `INTEREST`, `FEE`). `--from` and `--to` are the first and last settlement date (KST); either can be omitted.
- The exchange rate needs both `--base` and `--quote` (`KRW` or `USD`). The example asks for the KRW value of one USD.
- `order-history list` and `conditional-order-history list` need `--status OPEN` or `--status CLOSED`.

## Formats

`--format`, `--json-path` and `--columns` are options of each API command, so they appear in that command's help.

- **json** (default without a terminal): use it to answer questions. When the user asks for a table in a chat answer, fetch JSON and write a markdown table yourself.
- **table** (default on a terminal): `--format table` prints padded plain-text columns with a header row for a person at a terminal; an empty list prints `(no rows)`. Use it only when the user wants that terminal output itself.
- **csv**: `--format csv` writes CSV with a header row, quoted per RFC 4180, for a spreadsheet or a file the user asked for. Write it to a file only when the user asks for one, because it may contain private account data.

How rows are built: an array becomes one row per element and an object becomes one row, with its top-level keys as columns. In `table` and `csv` a cell holding an object or an array shows `[object]` and `null` is empty; only `json` prints the full value.

- `--json-path` selects a node of the result first: only `$`, `.key` and `[index]` are supported (`'$.items'`, `'$.items[0]'`), and a missing node is an error. The path is applied after the response arrives, so on an order write that error does not mean the order was not sent; do not use `--json-path` or `--columns` on order writes. Single-quote the path because of the `$`. Use it to reach a nested list, such as `$.items` (holdings), `$.transactions`, `$.orders`, `$.conditionalOrders`, `$.candles`, `$.records`, `$.rankings`, `$.sectors`, `$.stocks` or `$.etfs`; look at the JSON to see which.
- `--columns a,b` keeps only those top-level keys, in that order, in every format, `json` included. There are no dotted paths. A name that no row has is not an error: it is dropped from JSON and left empty in table and CSV, so check names against the JSON.
- There is no row filter. To filter, count or group rows for an answer, fetch the JSON once and work from that response. Running the same query again with a different format costs another rate-limited request and returns the same rows.

```sh
toss-invest-cli asset --format csv --json-path '$.items' --columns symbol,name,quantity,lastPrice,averagePurchasePrice
```

## Candle charts

The CLI has no chart output. `market-data-chart` (a stock) and `market-indicator-chart <symbol>` (an index or a KR bond yield) return candles as data: `$.candles` with `timestamp`, `openPrice`, `highPrice`, `lowPrice`, `closePrice` and `volume`, newest first, plus `nextBefore`.

- Use only the intervals the command's help lists for `--interval`: `1m` or `1d` (`market-indicator-chart` has `1m` for indices only). When the user asks for another interval (5 minutes, 1 hour, weekly), say that the API does not provide it and offer the available ones. Do not aggregate candles into another interval yourself.
- `--count` is 1-200 (server default 100). `market-data-chart` prices are adjusted for splits and dividends unless `--no-adjusted` is passed; say which when it matters.
- When the user asks to see a stock chart without specifying its interval or appearance (for example, “차트를 보여줘”), use the default stock chart below. Honor an explicit interval, range, indicators, or requested table instead.
- When the user asks for candle data or a table rather than a chart, answer from the JSON (the range, the open and close, the high and low), or write the table from the rows.

  ```sh
  toss-invest-cli market-data-chart --symbol AMD --interval 1m --count 120
  toss-invest-cli market-indicator-chart KOSPI --interval 1d --count 30
  ```

- Candle timestamps are in the CLI's time zone.

### Default stock chart

For a stock chart with no other specifications, display the latest 30 one-minute candles, 5-, 20- and 60-candle simple moving averages of closing prices, and per-candle volume bars in a separate panel below with a left-hand volume axis. Volume is total traded volume, not sell volume. The skill's `scripts/render-chart.mjs` draws exactly this chart, so use it rather than writing chart code. It needs Node.js (the CLI needs it too); when `node` is not available, say that the chart cannot be drawn and answer from the data instead.

1. Fetch `market-data-chart --symbol <symbol> --interval 1m --count 89`: 30 displayed candles plus 59 preceding candles for the first 60-candle average. Use `nextBefore` for additional pages if necessary and available; never invent missing candles. Follow an explicit user request for a different displayed range or supported interval, and fetch the extra history the averages need.
2. Pipe the response to the script, or pass the saved pages as files (they are merged by timestamp):

   ```sh
   toss-invest-cli market-data-chart --symbol ANT --interval 1m --count 89 | node <skill-dir>/scripts/render-chart.mjs --symbol ANT --no-png
   ```

   `<skill-dir>` is the folder that holds this skill's `SKILL.md`. Options: `--display <n>` candles shown (default 30), `--lang ko|en` labels and volume units (default `ko`; use `en` when answering in English), `--interval 1m|1d` (inferred), `--out <path-without-extension>` (default: a temp folder). Leave out `--no-png` only when you need the PNG (step 3). The script never opens a window. It writes `<base>.svg`, `<base>.html` and, without `--no-png`, tries `<base>.png` (headless Chrome, `rsvg-convert`, ImageMagick, then macOS `qlmanage`). It prints a JSON summary on stdout: the `files`, `range`, `currency`, `utcOffset`, the `first` and `latest` candles with their averages, `missingMa`/`partialMa` (averages without enough history, which the chart omits rather than fills), `nextBefore`, and `warnings`. It exits 1 with `Error: ...` on stderr for input it cannot read.
3. Show the chart inside the conversation when the environment can, and open nothing:
   - If the environment can display an HTML file in the conversation (for example, the Claude app's file preview), show `files.html`. It has hover details and follows dark mode.
   - Otherwise, if it can display an image, run the script again without `--no-png` and show `files.png`.
   - Only when neither is possible, or no PNG was made (`files.png` is `null`), open `files.html` in the user's browser (`open` on macOS, `xdg-open` on Linux, `start` on Windows) and say so.
4. Answer from the summary, not from reading the image: the displayed range and time zone, the currency, when the chart was made (`generatedAt`), that the latest candle may still be forming and the chart does not refresh, any omitted averages and any `warnings`. If the market is closed or the data is stale, name the latest candle's timestamp. Do not describe trends as predictions.

The script follows the look below. When you draw a chart yourself (another interval, other indicators or a style the user asked for), keep the same rules: sort by timestamp, compute each average from the most recent N actual closes, show nothing until N candles exist, never fill gaps, and do not call a 60-candle average "60 minutes" across gaps.

Unless the user asks for another look, draw it this way:

- **Candle colors** follow the Korean convention: a rising candle (close ≥ open) is red and a falling one is blue. Do not use the US green/red scheme. Color each volume bar like its candle.
- **Moving averages** are solid lines: 5 in amber, 20 in violet, 60 in green. Label them by candle count (`5봉`, `20봉`, `60봉`, or `MA5`, `MA20`, `MA60`), never in minutes (`5분`).
- **Volume axis** shows Korean units when answering in Korean (`0주`, `36.0만`, `72.0만`), and `K`/`M` otherwise.
- **Price axis** fits the displayed candles: from just below the lowest low to just above the highest high, padded by about 5% of that range and rounded to a readable step. Never start it at zero or at a fixed round number far from the data; check that the charting library does not force a zero baseline (Chart.js bar charts do by default, so set `min` and `max`).
- **Layout**: the price panel on top with a left-hand price axis in the candle's currency, the volume panel below, both with HH:MM time labels on the x-axis. Put the legend below the chart: up candle, down candle, then the three averages.

## Symbols

Commands take symbols, not company names: a 6-character code for Korean stocks (`005930`) and the ticker for US stocks (`AAPL`). There is no name search. When the user gives only a name and you are not sure of the symbol, list the market with `stock-all` and match the `name` field (the Korean name) yourself, then confirm with `stock get`, which also returns `englishName`. `stock-all` returns the whole market in one response (thousands of rows for a US market), so fetch it once and search that response rather than repeating it.

```sh
toss-invest-cli stock-all --market KOSPI --columns symbol,name
toss-invest-cli stock get --symbols 005930
```

## Dates and times

- **Dates**: date options such as `--from`, `--to`, `--until`, `--date` and `--expire-date` are `YYYY-MM-DD` calendar dates in KST, whatever the time zone setting. They are sent unchanged. Calendar dates in a response (`settlementDate`, `date`) also stay as the API sent them.
- **Times**: the CLI rewrites every date-time in a response into the zone named by `TOSS_INVEST_TIMEZONE`, or the system time zone when it is unset, with the offset in the value (`2026-11-21T09:59:59+09:00`). `config show` prints which zone is in use. Quote times as returned, in that zone; do not convert them to UTC or KST yourself. A date-time such as `transactionTime` can fall on a different day than the KST `settlementDate` beside it.
- **Date-time options** (`--before`, `market-info exchange-rate --date-time`) need an offset or `Z` (`2026-09-01T09:00:00+09:00`); a value without one is rejected. They are sent unchanged, and `TOSS_INVEST_TIMEZONE` does not apply to them.
- A `TOSS_INVEST_TIMEZONE` that is not an IANA zone makes API commands fail with a hint to run `config set timezone <zone>`; tell the user. The check runs after the response arrives, so the request has already run: after an order or conditional-order write fails this way, treat the outcome as unknown and read the open orders before doing anything else (see [orders](orders.md#exit-codes)).

## Pagination

The CLI prints one page and has no option that reads them all. There are three kinds of pages; pass the next key unchanged and keep the same filters.

| Commands | Page options | Next key | More pages when |
| --- | --- | --- | --- |
| `transaction`, `order-history list --status CLOSED`, `conditional-order-history list` | `--cursor`, `--limit` (1-100, server default 20) | `$.nextCursor` | `hasNext` is `true` |
| `stock-trading-trend <operation>`, `market-indicator investor-trading` | `--until`, `--count` (1-100, server default 10) | `$.nextUntil` | `nextUntil` is not `null` |
| `market-data-chart`, `market-indicator-chart` | `--before`, `--count` (1-200, server default 100) | `$.nextBefore` | `nextBefore` is not `null` |

- The default page is small: 22 dividends in a year do not fit in one default `transaction` page. Narrow the request first with the filters the command's help lists (types and dates for `transaction`, which has no symbol filter; `--symbol` and dates for orders) and raise `--limit` to 100. Every page is a separate rate-limited request.
- Before you total or count rows, check for a next page. A page may hold fewer rows than `--limit`, or none, and still have a next page, so trust `hasNext`, not the row count. If you stop early, say that the answer covers only part of the history.
- `order-history list --status OPEN` returns every open order at once; `--cursor` and `--limit` do not apply to it.
- Once you have every page, count and group the rows yourself instead of repeating the query per symbol or per type.

```sh
toss-invest-cli transaction --types DIVIDEND --from 2026-01-01 --limit 100
toss-invest-cli transaction --types DIVIDEND --from 2026-01-01 --limit 100 --cursor '<nextCursor>'
```

## Retries

Reads (GET) retry by themselves on network errors and 502, 503 and 504, and every method retries on 429, which the server never ran. A request is retried at most 3 times, waiting `Retry-After` on 429, otherwise 1s, 2s and 4s plus jitter. Do not wrap a read in your own retry loop. When the retries run out, the command prints the error on stderr and exits 1. Writes (order and conditional-order create, modify and cancel) are never retried on a network error or 5xx, because the request may already have run; see [orders](orders.md#exit-codes).
