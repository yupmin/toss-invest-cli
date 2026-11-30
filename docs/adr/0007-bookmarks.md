# 0007. Keep bookmarks as named lists of stock codes in `.state-dir`

- Status: Accepted; storage and `show` superseded by [ADR 0008](0008-bookmark-database.md)
- Date: 2026-11-29

## Context

A user wants to keep named lists of stock codes, such as a list of tech stocks, and come back to them later. The Toss Open API has no watchlist endpoint, so the CLI stores the lists itself. The lists go in the per-directory state folder next to the token (ADR 0001).

## Decision

- A bookmark is the file `<cli-root>/.state-dir/bookmark-<key>.json`, mode `0600`, holding `{ "name": string, "items": string[] }`. `items` keeps the codes in the order they were added. Every item is upper-case letters, digits, `.` and `-` (`/^[A-Z0-9.-]+$/`); the store refuses to write any other item, and reading a file with any other item fails with `Invalid bookmark file <path>`.
- A key may contain only letters, digits, `_` and `-`, because the key becomes part of the file name. The CLI rejects a key such as `../x` before it touches the disk.
- The commands are:
  - `bookmark list` prints `key`, `name` and `item-counts` for each bookmark, sorted by key. It takes the output options of ADR 0004.
  - `bookmark store <key> [--name <name>]` creates an empty bookmark. `--name` is optional; without it the name is `""`. When the key exists, the command fails and leaves the file alone.
  - `bookmark update <key> [--name <name>] [--items <symbols>]` changes the name, replaces the items, or both; an option left out keeps its value. At least one is required. `--items` takes comma-separated codes, trimmed, upper-cased and without repeats, and checks them with the stocks API the same way as `attach-item`. If any code is not a stock code, the command exits 1 with `Not stock codes: <symbols>. Bookmark <key> was not changed.` and changes neither the items nor the name, because a replace that silently drops a mistyped code would lose it. `--items ""` clears the list; `--name ""` clears the name. A missing key exits 1.
  - `bookmark destroy <key> --yes` deletes the file. Without `--yes` it deletes nothing and exits 1 with `Deleting bookmark <key> cannot be undone. Run again with --yes to delete it.` There is no interactive prompt, so a script or an agent has to pass `--yes` on purpose, as with orders (ADR 0006). A missing key is reported first.
  - `bookmark show <key>` prints `Name: <name>` and then one code per line, or `(no items)`.
  - `bookmark attach-item <key> <symbols>` appends one code or comma-separated codes (`005930,AAPL`). Codes are trimmed and upper-cased (`aapl` becomes `AAPL`), and empty ones and repeats are dropped. Each code is then checked with the stocks API (`GET /api/v1/stocks`, the call behind `stock get`), all codes in one request (200 per request). A code the API does not return is not a stock code: it is skipped with the warning `<symbol> is not a stock code, not added`. A code with characters outside the item pattern (upper-case letters, digits, `.` and `-`), such as a company name, is skipped the same way without being sent, because one such code makes the API reject the whole request with 400. Codes already in the list are skipped with a warning, and the rest are written at once. So `attach-item` and `update --items` need credentials and a network connection; the other bookmark commands do not. `bookmark detach-item <key> <symbols>` removes one code or comma-separated codes; codes are trimmed and upper-cased first, so `aapl` removes `AAPL`, and empty ones and repeats are dropped. A code not in the list is skipped with a warning, and the rest are removed at once.
- `show`, `destroy`, `attach-item` and `detach-item` exit 1 when the key does not exist.
- Attaching a code that is already in the bookmark prints a warning on stderr, changes nothing, and exits 0. Detaching a code that is not in the bookmark does the same. The bookmark already has the state the user asked for, so a script can repeat the call.
- A file that is not valid JSON, or that does not have this shape, fails the command with an error that names the file. The CLI does not repair or skip the file.
- `detach-item` does not check that a code exists. It trims and upper-cases the codes and rejects a list with no codes.

## Consequences

- Bookmarks are per directory, like the rest of the configuration.
- Bookmarks are git-ignored with `.state-dir/`.
- An agent that must not read `.state-dir/` can still see bookmarks through `bookmark list` and `bookmark show`.
- There is no lock. Two processes that change one bookmark at the same moment can lose one of the changes.

## Alternatives considered

| Option | Why not |
| --- | --- |
| One `bookmarks.json` for all lists | Every change rewrites every list, and one bad edit breaks all of them. |
| `store` overwrites an existing key | A typo in the key would erase a list. |
| Store codes without checking them | A typo or a company name would sit in the list and break later lookups such as `market-data prices --symbols`. |
| Fail the whole attach when one code is not a stock code | The valid codes would need a second command. Skipping with a warning matches how duplicates are handled. |
| Prompt for confirmation on a terminal | Agents and scripts run without a terminal. One rule for every caller is easier to reason about, and the skill already makes an agent ask the user before adding `--yes`. |
| Fail on a duplicate attach or a missing detach | The bookmark already matches the request. A failure would break scripts that repeat the call. |
| Allow any key and escape it into the file name | Escaped file names are hard to read, and letters, digits, `_` and `-` cover real list names. |
