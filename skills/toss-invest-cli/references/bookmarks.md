# Bookmarks

`bookmark` keeps named lists of stock codes, each with a quantity, currency and average cost, in a database the user chose for this working directory: a SQLite file under `.state-dir/` by default, or MySQL ([database](setup.md#bookmark-database)). It is not the Toss app's watchlist (the Open API has none). Only `attach-item` and `store`/`update` with `--items` call the API (to check the codes), so the other commands work without credentials. Read and change bookmarks only with these commands, never by opening the database file or querying the database yourself.

## Contents

- [Commands](#commands)
- [Finding a bookmark](#finding-a-bookmark)
- [Data for a bookmark's stocks](#data-for-a-bookmarks-stocks)
- [Changing bookmarks](#changing-bookmarks)
- [Messages and exit codes](#messages-and-exit-codes)

## Commands

A bookmark has a **key** (the identifier in every command: 1 to 64 letters, digits, `_` and `-`), a **name** (free text up to 255 characters, may be empty), a **deposit** (the cash the user keeps in that account, `0` until set) in a **currency** (`USD` or `KRW`, `USD` until set), and **items**: stock codes in the order they were added, each with a `quantity`, a `currency` (`USD` or `KRW`) and an `average-cost`. A field never set is `0`, `USD` and `0`, so a `0` quantity or average cost usually means the user did not enter it, and a `USD` currency on a Korean code means the same.

| Command | What it does |
| --- | --- |
| `bookmark list` | Rows of `key`, `name`, `item-counts`, sorted by key. Takes `--format`, `--columns`, `--json-path`; JSON by default without a terminal. |
| `bookmark show <key>` | JSON by default without a terminal: `key`, `name`, `deposit`, `currency`, `created-at`, `updated-at` and `items` (`symbol`, `quantity`, `currency`, `average-cost`). When `TOSS_INVEST_TIMEZONE` is set, `created-at` and `updated-at` use that zone (like API output); when unset they stay UTC (`...Z`). `--format csv` prints only the item rows; `--format table` prints `Name: <name>` and `Deposit: <deposit> <currency>` above them. Takes `--columns` and `--json-path`. |
| `bookmark store <key> [--name <name>] [--items <symbols>]` | Creates a bookmark, empty or with the given codes. Without `--name` the name is `""`. Fails if the key exists, or if any code in `--items` is not a stock code. |
| `bookmark update <key> [--name <name>] [--deposit <n>] [--currency USD\|KRW] [--items <symbols>]` | Renames, sets the deposit or its currency, replaces the whole item list, or several. At least one option; fields not given keep their value. `--items` checks every code; if any is not a stock code, nothing changes. Codes that stay keep their fields and position. `--items ""` empties the list. |
| `bookmark attach-item <key> <symbols> [--quantity <n>] [--average-cost <n>] [--currency USD\|KRW]` | Appends one code or comma-separated codes (`005930,AAPL`) after checking them with the stocks API. Codes that are not stock codes are skipped. The options apply to every code added. |
| `bookmark update-item <key> <symbols> [--quantity <n>] [--average-cost <n>] [--currency USD\|KRW]` | Sets those fields on codes already in the bookmark; fields not given keep their value. At least one option. If any code is not in the bookmark, nothing changes. |
| `bookmark detach-item <key> <symbols>` | Removes one code or comma-separated codes. Codes not in the list are skipped with a warning. |
| `bookmark destroy <key> --yes` | Deletes the bookmark and its items. Without `--yes` it deletes nothing and exits 1. |

Codes are trimmed and upper-cased (`aapl` is stored as `AAPL`, and `detach-item <key> aapl` removes it); in comma-separated lists, empty entries and repeats are dropped. A bookmark holds only upper-case letters, digits, `.` and `-`. `attach-item` looks every code up with the same API as `stock get` and adds only the codes it finds. A company name (`삼성전자`) or an unknown code is skipped with `<symbol> is not a stock code, not added`, so pass symbols ([symbols](output.md#symbols)). `store --items` and `update --items` run the same check but fail with `Not stock codes: <symbols>. Bookmark <key> was not changed.` instead of skipping ([replace](#changing-bookmarks)).

## Finding a bookmark

Users often name a bookmark by its name ("삼성증권 IRP 북마크") rather than its key. Run `bookmark list` and match the `name` column, then use that row's `key`. A partial name counts: "IRP 북마크" matches "삼성증권 IRP" when it is the only name that contains "IRP". When no name matches or several do, show the list and ask which one; do not guess.

## Data for a bookmark's stocks

To answer about the stocks in a bookmark ("내 IRP 북마크 종목 현재가"):

1. Find the key ([above](#finding-a-bookmark)) and run `bookmark show <key>`. The codes are the `symbol` of each entry in `items`; `bookmark show <key> --format csv --columns symbol` prints just them, one per line after the header.
2. Pass all codes in one call with `--symbols` (up to 200), for example `market-data prices --symbols 360750,458730,157450`. Add `stock get --symbols ...` when you need the stock names. Both return rows in their own order, not the order of `--symbols`, so join them by `symbol`.
3. Answer as for any other read: follow [price time](answering.md#price-time) and end with the fetch time ([fetch time](answering.md#fetch-time)).

A bookmark whose `items` is empty has nothing to look up; say so instead of calling the API.

`deposit`, `quantity`, `currency` and `average-cost` are what the user typed in, not data from their account. When you combine them with prices (for example a value or a gain), say that the figure comes from the bookmark's numbers, and use `asset` when the user wants what they actually hold ([holdings scope](answering.md#holdings-summary-vs-items)).

## Changing bookmarks

Run `store`, `update`, `attach-item`, `update-item`, `detach-item` or `destroy` only when the user asks for that change. Reading a bookmark is not permission to edit it.

**When to confirm first.** A change that only adds, renames or sets the fields the user gave (`store`, `attach-item`, `update --name`, `update --deposit`, `update --currency`, `update-item`) or removes only the codes the user named (`detach-item`) runs on the request itself. A change that drops codes the user did not name (`update --items`) or deletes a bookmark (`destroy`) cannot be undone: first tell the user the bookmark (name and key) and the codes that will be lost, and run it only after they say yes.

- **Add.** "Add X" is `attach-item <key> <symbols>`, which keeps the existing codes. It checks each code itself, so do not look codes up with `stock get` first.
- **Quantity, cost or currency.** "I hold 10 AAPL at 180 dollars" for a code already in the bookmark is `update-item <key> AAPL --quantity 10 --average-cost 180 --currency USD`; for a new code, pass the same options to `attach-item`. Pass only the fields the user gave.
- **Deposit.** "IRP has 1,250,000 won in cash" is `update <key> --deposit 1250000 --currency KRW`. Pass `--currency` only when the user gave it or the amount's unit makes it plain.
- **Replace.** "Change the list to X" is `update <key> --items <symbols>`. `update` fails without changing anything if any code is not a stock code, so check the codes with `stock get --symbols <symbols>` and drop any it does not return before confirming with the user.
- **New bookmark.** When the user gives only a name such as "삼성증권 IRP", propose a key in letters, digits, `_` and `-` (for example `samsung-irp`) and pass the name with `--name`. To create a list with codes, run `store <key> --items <symbols>`, after checking the codes as for a replace, or `store` and then `attach-item`.
- **Destroy** only the bookmark the user named, even when they asked for the deletion in so many words:
  1. Run `bookmark show <key>` and show the user the name, the key and every code in it.
  2. Ask them to confirm deleting that bookmark, and say it cannot be undone.
  3. Only after an explicit yes to that question, run `bookmark destroy <key> --yes`. Never add `--yes` before that answer, and never carry a yes over to another bookmark.
  4. Run `bookmark list` to show that it is gone.
- **Companies to codes.** When the user names companies ("삼성전자", "애플"), find their symbols first ([symbols](output.md#symbols)) and pass the codes, not the names. When `attach-item` reports a code as not a stock code, tell the user which ones were skipped instead of retrying with guesses.

After a change, run `bookmark show <key>` and report the resulting list.

## Messages and exit codes

| Situation | Output | Exit |
| --- | --- | --- |
| Attaching a company name or an unknown code | warning `<symbol> is not a stock code, not added`; the other codes are still added | 0 |
| Attaching a code already in the list | warning `<symbol> is already in bookmark <key>`, that code unchanged (use `update-item` to change its fields) | 0 |
| Detaching a code not in the list | warning `<symbol> is not in bookmark <key>`, nothing changed for it | 0 |
| `update-item` on a code not in the list | `Not in bookmark <key>: <symbols>. Bookmark <key> was not changed.` | 1 |
| `update` without an option | usage error asking for `--name`, `--items`, `--deposit`, `--currency` or several | 1 |
| `update-item` without an option | usage error asking for `--quantity`, `--average-cost`, `--currency` or several | 1 |
| `destroy` without `--yes` | `Deleting bookmark <key> cannot be undone. Run again with --yes to delete it.`, nothing deleted | 1 |
| `store` on an existing key | `Bookmark <key> already exists` | 1 |
| Any other command on a missing key | `Bookmark <key> does not exist` | 1 |
| A key with other characters, or longer than 64 | usage error naming the allowed characters | 1 |
| The tables were never created | `The bookmark tables do not exist. Run \`toss-invest-cli config database generate\` first.` | 1 |
| Database settings that are wrong, or a database that cannot be reached | `TOSS_INVEST_DATABASE must be sqlite or mysql ...`, `Missing MySQL settings (...)`, or the driver's error | 1 |

For the last two, follow [database](setup.md#bookmark-database): do not create tables, edit `.env` or query the database yourself.
