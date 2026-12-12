# Local brokerages

`brokerage` keeps named lists of stock codes, each with a quantity, currency and average cost, in a database the user chose for this working directory: a SQLite file under `.state-dir/` by default, or MySQL ([database](setup.md#bookmark-database)). It is not the Toss app's watchlist (the Open API has none). Only `attach-item` and `store`/`update` with `--items` call the API (to check the codes) unless `--force` is set, so the other commands work without credentials. Read and change brokerages only with these commands, never by opening the database file or querying the database yourself.

## Contents

- [Commands](#commands)
- [Finding a brokerage](#finding-a-brokerage)
- [Data for a brokerage's stocks](#data-for-a-brokerages-stocks)
- [Changing brokerages](#changing-brokerages)
- [Messages and exit codes](#messages-and-exit-codes)

## Commands

A brokerage has a **key** (the identifier in every command: 1 to 64 letters, digits, `_` and `-`), a **name** (free text up to 255 characters, may be empty), a **deposit** (the cash the user keeps in that account, `0` until set) in a **currency** (`USD` or `KRW`, `USD` until set), and **items**: stock codes in the order they were added, each with a `quantity`, a `currency` (`USD` or `KRW`) and an `average-cost`. A field never set is `0`, `USD` and `0`, so a `0` quantity or average cost usually means the user did not enter it, and a `USD` currency on a Korean code means the same.

| Command | What it does |
| --- | --- |
| `brokerage list` | Rows of `key`, `name`, `item-counts`, sorted by key. Takes `--format`, `--columns`, `--json-path`; JSON by default without a terminal. |
| `brokerage show <key>` | JSON by default without a terminal: `key`, `name`, `deposit`, `currency`, `created-at`, `updated-at` and `items` (`symbol`, `quantity`, `currency`, `average-cost`). When `TOSS_INVEST_TIMEZONE` is set, `created-at` and `updated-at` use that zone (like API output); when unset they stay UTC (`...Z`). `--format csv` prints only the item rows; `--format table` prints `Name: <name>` and `Deposit: <deposit> <currency>` above them. Takes `--columns` and `--json-path`. |
| `brokerage store <key> [--name <name>] [--items <symbols>]` | Creates a brokerage, empty or with the given codes. Without `--name` the name is `""`. Fails if the key exists, or if any code in `--items` is not a stock code. |
| `brokerage update <key> [--name <name>] [--deposit <n>] [--currency USD\|KRW] [--items <symbols>]` | Renames, sets the deposit or its currency, replaces the whole item list, or several. At least one option; fields not given keep their value. `--items` checks every code; if any is not a stock code, nothing changes. Codes that stay keep their fields and position. `--items ""` empties the list. |
| `brokerage attach-item <key> <symbols> [--force] [--quantity <n>] [--average-cost <n>] [--currency USD\|KRW]` | Appends codes after checking them with the stocks API unless `--force` is set. Codes that are not stock codes are skipped. The quantity/cost options apply to every code added. |
| `brokerage update-item <key> <symbols> [--quantity <n>] [--average-cost <n>] [--currency USD\|KRW]` | Sets those fields on codes already in the brokerage; fields not given keep their value. At least one option. If any code is not in the brokerage, nothing changes. |
| `brokerage detach-item <key> <symbols>` | Removes one code or comma-separated codes. Codes not in the list are skipped with a warning. |
| `brokerage destroy <key> --yes` | Deletes the brokerage and its items. Without `--yes` it deletes nothing and exits 1. |

Codes are trimmed and upper-cased (`aapl` is stored as `AAPL`, and `detach-item <key> aapl` removes it); in comma-separated lists, empty entries and repeats are dropped. A brokerage holds only upper-case letters, digits, `.` and `-`. `attach-item` looks every code up with the same API as `stock get` and adds only the codes it finds. A company name (`삼성전자`) or an unknown code is skipped with `<symbol> is not a stock code, not added`, so pass symbols ([symbols](output.md#symbols)). `store --items` and `update --items` run the same check but fail with `Not stock codes: <symbols>. Brokerage <key> was not changed.` instead of skipping ([replace](#changing-brokerages)).

## Finding a brokerage

Users often name a brokerage by its name ("삼성증권 IRP") rather than its key. Run `brokerage list` and match the `name` column, then use that row's `key`. A partial name counts: "IRP 계좌" matches "삼성증권 IRP" when it is the only name that contains "IRP". When no name matches or several do, show the list and ask which one; do not guess.

## Data for a brokerage's stocks

To answer about the stocks in a brokerage ("내 IRP 종목 현재가"):

1. Find the key ([above](#finding-a-brokerage)) and run `brokerage show <key>`. The codes are the `symbol` of each entry in `items`; `brokerage show <key> --format csv --columns symbol` prints just them, one per line after the header.
2. Pass all codes in one call with `--symbols` (up to 200), for example `market-data prices --symbols 360750,458730,157450`. Add `stock get --symbols ...` when you need the stock names. Both return rows in their own order, not the order of `--symbols`, so join them by `symbol`.
3. Answer as for any other read: follow [price time](answering.md#price-time) and end with the fetch time ([fetch time](answering.md#fetch-time)).

A brokerage whose `items` is empty has nothing to look up; say so instead of calling the API.

`deposit`, `quantity`, `currency` and `average-cost` are what the user typed in, not data from their account. When you combine them with prices (for example a value or a gain), say that the figure comes from the brokerage's numbers, and use `asset` when the user wants what they actually hold ([holdings scope](answering.md#holdings-summary-vs-items)).

## Changing brokerages

Run `store`, `update`, `attach-item`, `update-item`, `detach-item` or `destroy` only when the user asks for that change. Reading a brokerage is not permission to edit it.

**When to confirm first.** A change that only adds, renames or sets the fields the user gave (`store`, `attach-item`, `update --name`, `update --deposit`, `update --currency`, `update-item`) or removes only the codes the user named (`detach-item`) runs on the request itself. A change that drops codes the user did not name (`update --items`) or deletes a brokerage (`destroy`) cannot be undone: first tell the user the brokerage (name and key) and the codes that will be lost, and run it only after they say yes.

- **Add.** "Add X" is `attach-item <key> <symbols>`, which keeps the existing codes. It checks each code itself, so do not look codes up with `stock get` first.
- **Quantity, cost or currency.** "I hold 10 AAPL at 180 dollars" for a code already in the brokerage is `update-item <key> AAPL --quantity 10 --average-cost 180 --currency USD`; for a new code, pass the same options to `attach-item`. Pass only the fields the user gave.
- **Deposit.** "IRP has 1,250,000 won in cash" is `update <key> --deposit 1250000 --currency KRW`. Pass `--currency` only when the user gave it or the amount's unit makes it plain.
- **Replace.** "Change the list to X" is `update <key> --items <symbols>`. `update` fails without changing anything if any code is not a stock code, so check the codes with `stock get --symbols <symbols>` and drop any it does not return before confirming with the user.
- **New account.** When the user gives only a name such as "삼성증권 IRP", propose a key in letters, digits, `_` and `-` (for example `samsung-irp`) and pass the name with `--name`. To create a list with codes, run `store <key> --items <symbols>`, after checking the codes as for a replace, or `store` and then `attach-item`.
- **Destroy** only the brokerage the user named, even when they asked for the deletion in so many words:
  1. Run `brokerage show <key>` and show the user the name, the key and every code in it.
  2. Ask them to confirm deleting that account, and say it cannot be undone.
  3. Only after an explicit yes to that question, run `brokerage destroy <key> --yes`. Never add `--yes` before that answer, and never carry a yes over to another account.
  4. Run `brokerage list` to show that it is gone.
- **Companies to codes.** When the user names companies ("삼성전자", "애플"), find their symbols first ([symbols](output.md#symbols)) and pass the codes, not the names. When `attach-item` reports a code as not a stock code, tell the user which ones were skipped instead of retrying with guesses.

After a change, run `brokerage show <key>` and report the resulting list.

## Messages and exit codes

| Situation | Output | Exit |
| --- | --- | --- |
| Attaching a company name or an unknown code | warning `<symbol> is not a stock code, not added`; the other codes are still added | 0 |
| Attaching a code already in the list | warning `<symbol> is already in brokerage <key>`, that code unchanged (use `update-item` to change its fields) | 0 |
| Detaching a code not in the list | warning `<symbol> is not in brokerage <key>`, nothing changed for it | 0 |
| `update-item` on a code not in the list | `Not in brokerage <key>: <symbols>. Brokerage <key> was not changed.` | 1 |
| `update` without an option | usage error asking for `--name`, `--items`, `--deposit`, `--currency` or several | 1 |
| `update-item` without an option | usage error asking for `--quantity`, `--average-cost`, `--currency` or several | 1 |
| `destroy` without `--yes` | `Deleting brokerage <key> cannot be undone. Run again with --yes to delete it.`, nothing deleted | 1 |
| `store` on an existing key | `Brokerage <key> already exists` | 1 |
| Any other command on a missing key | `Brokerage <key> does not exist` | 1 |
| A key with other characters, or longer than 64 | usage error naming the allowed characters | 1 |
| The tables were never created | `The brokerage tables do not exist. Run \`toss-invest-cli config database generate\` first.` | 1 |
| Database settings that are wrong, or a database that cannot be reached | `TOSS_INVEST_DATABASE must be sqlite or mysql ...`, `Missing MySQL settings (...)`, or the driver's error | 1 |

For the last two, follow [database](setup.md#bookmark-database): do not create tables, edit `.env` or query the database yourself.
