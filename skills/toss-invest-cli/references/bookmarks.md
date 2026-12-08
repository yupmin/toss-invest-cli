# Bookmarks

`bookmark` keeps one saved list of stock codes in the database configured for this working directory (SQLite under `.state-dir/` by default, or MySQL; see [database](setup.md#bookmark-database)). It is not the Toss app's watchlist. Only `add` calls the stocks API to check codes. Read and change the list only with these commands, never by opening the database yourself.

## Commands

| Command | What it does |
| --- | --- |
| `bookmark list` | Rows of `symbol`, in save order. Takes `--format`, `--columns`, `--json-path`; JSON by default without a terminal. |
| `bookmark add <symbols>` | Appends codes after checking them with the stocks API. Skips unknown codes and codes already saved (warnings on stderr). Comma-separated, case-insensitive. |
| `bookmark remove <symbols>` | Removes codes from the list; warns when a code was not saved. |

Symbols are upper-case letters, digits, `.` and `-`. Pass symbols, not company names ([symbols](output.md#symbols)).

## Prices for saved symbols

1. Run `bookmark list` (or `--format csv --columns symbol`) for the codes.
2. Fetch market data with `--symbols` in one call (up to 200), e.g. `market-data prices --symbols 005930,AAPL`.

## Messages

| Situation | Output | Exit |
| --- | --- | --- |
| Unknown code on `add` | warning `<symbol> is not a stock code, not saved` | 0 |
| Already saved on `add` | warning `<symbol> is already saved` | 0 |
| Not saved on `remove` | warning `<symbol> is not saved` | 0 |
| Tables missing | `The database tables do not exist. Run \`toss-invest-cli config database generate\` first.` | 1 |

See [database](setup.md#bookmark-database) for setup.