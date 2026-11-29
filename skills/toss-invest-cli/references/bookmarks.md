# Bookmarks

`bookmark` keeps named lists of stock codes in the user's working directory. It is not the Toss app's watchlist (the Open API has none), and only `attach-item` calls the API (to check the codes), so the other commands work without credentials. The lists live under `.state-dir/`: read and change them only with these commands, never by opening the files.

## Contents

- [Commands](#commands)
- [Finding a bookmark](#finding-a-bookmark)
- [Data for a bookmark's stocks](#data-for-a-bookmarks-stocks)
- [Changing bookmarks](#changing-bookmarks)
- [Messages and exit codes](#messages-and-exit-codes)

## Commands

A bookmark has a **key** (the identifier in every command: letters, digits, `_` and `-` only), a **name** (free text, may be empty) and **items** (stock codes in the order they were added).

| Command | What it does |
| --- | --- |
| `bookmark list` | Rows of `key`, `name`, `item-counts`, sorted by key. Takes `--format`, `--columns`, `--json-path`; JSON by default without a terminal. |
| `bookmark show <key>` | Plain text: `Name: <name>`, then one code per line, or `(no items)`. |
| `bookmark store <key> [--name <name>]` | Creates an empty bookmark. Without `--name` the name is `""`. Fails if the key exists. |
| `bookmark update <key> [--name <name>] [--items <symbols>]` | Renames, replaces the whole item list, or both. At least one option. `--items` checks every code; if any is not a stock code, nothing changes. `--items ""` empties the list. |
| `bookmark attach-item <key> <symbols>` | Appends one code or comma-separated codes (`005930,AAPL`) after checking them with the stocks API. Codes that are not stock codes are skipped. |
| `bookmark detach-item <key> <symbols>` | Removes one code or comma-separated codes. Codes not in the list are skipped with a warning. |
| `bookmark destroy <key> --yes` | Deletes the bookmark. Without `--yes` it deletes nothing and exits 1. |

Codes are trimmed and upper-cased (`aapl` is stored as `AAPL`, and `detach-item <key> aapl` removes it); in comma-separated lists, empty entries and repeats are dropped. A bookmark holds only upper-case letters, digits, `.` and `-`. `attach-item` looks every code up with the same API as `stock get` and adds only the codes it finds. A company name (`삼성전자`) or an unknown code is skipped with `<symbol> is not a stock code, not added`, so pass symbols ([symbols](output.md#symbols)). `update --items` runs the same check but fails with `Not stock codes: <symbols>. Bookmark <key> was not changed.` instead of skipping ([replace](#changing-bookmarks)).

## Finding a bookmark

Users often name a bookmark by its name ("삼성증권 IRP 북마크") rather than its key. Run `bookmark list` and match the `name` column, then use that row's `key`. A partial name counts: "IRP 북마크" matches "삼성증권 IRP" when it is the only name that contains "IRP". When no name matches or several do, show the list and ask which one; do not guess.

## Data for a bookmark's stocks

To answer about the stocks in a bookmark ("내 IRP 북마크 종목 현재가"):

1. Find the key ([above](#finding-a-bookmark)) and run `bookmark show <key>`. The lines after `Name:` are the codes.
2. Pass all codes in one call with `--symbols` (up to 200), for example `market-data prices --symbols 360750,458730,157450`. Add `stock get --symbols ...` when you need the stock names. Both return rows in their own order, not the order of `--symbols`, so join them by `symbol`.
3. Answer as for any other read: follow [price time](answering.md#price-time) and end with the fetch time ([fetch time](answering.md#fetch-time)).

A bookmark that shows `(no items)` has nothing to look up; say so instead of calling the API.

## Changing bookmarks

Run `store`, `update`, `attach-item`, `detach-item` or `destroy` only when the user asks for that change. Reading a bookmark is not permission to edit it.

**When to confirm first.** A change that only adds or renames (`store`, `attach-item`, `update --name`) or removes only the codes the user named (`detach-item`) runs on the request itself. A change that drops codes the user did not name (`update --items`) or deletes a bookmark (`destroy`) cannot be undone: first tell the user the bookmark (name and key) and the codes that will be lost, and run it only after they say yes.

- **Add.** "Add X" is `attach-item <key> <symbols>`, which keeps the existing codes. It checks each code itself, so do not look codes up with `stock get` first.
- **Replace.** "Change the list to X" is `update <key> --items <symbols>`. `update` fails without changing anything if any code is not a stock code, so check the codes with `stock get --symbols <symbols>` and drop any it does not return before confirming with the user.
- **New bookmark.** When the user gives only a name such as "삼성증권 IRP", propose a key in letters, digits, `_` and `-` (for example `samsung-irp`) and pass the name with `--name`. To create a list with codes, run `store` and then `attach-item <key> <symbols>`.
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
| Attaching a code already in the list | warning `<symbol> is already in bookmark <key>`, file unchanged | 0 |
| Detaching a code not in the list | warning `<symbol> is not in bookmark <key>`, file unchanged | 0 |
| `destroy` without `--yes` | `Deleting bookmark <key> cannot be undone. Run again with --yes to delete it.`, nothing deleted | 1 |
| `store` on an existing key | `Bookmark <key> already exists` | 1 |
| Any other command on a missing key | `Bookmark <key> does not exist` | 1 |
| A key with other characters | usage error naming the allowed characters | 1 |
| A damaged bookmark file, or one with an item outside upper-case letters, digits, `.` and `-` (for example hand-edited `aapl`) | `Invalid bookmark file ...` | 1 |

A damaged file is not something to repair by hand. Tell the user and let them decide whether to `destroy` and recreate the bookmark.
