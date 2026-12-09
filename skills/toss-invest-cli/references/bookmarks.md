# Bookmarks

`bookmark` keeps named groups of stock codes in the database configured for this working directory (SQLite under `.state-dir/` by default, or MySQL; see [database](setup.md#bookmark-database)). It is not the Toss app's watchlist. `attach-item` calls the stocks API to check codes unless `--force` is set. Read and change bookmarks only with these commands, never by opening the database yourself.

## Commands

| Command | What it does |
| --- | --- |
| `bookmark list` | Groups with `key`, `name`, and `item-counts`. `--format`, `--columns`, `--json-path`. |
| `bookmark show <key>` | Group name and symbol rows (`symbol` only). |
| `bookmark store <key> --name <name>` | Create an empty group. |
| `bookmark update <key> --name <name>` | Change the display name only. |
| `bookmark destroy <key> --yes` | Delete the group and its symbols. |
| `bookmark attach-item <key> <symbols>` | Add symbols; skips unknown codes and duplicates (warnings). `--force` skips the API. |
| `bookmark detach-item <key> <symbols>` | Remove symbols; warns when a code is not in the group. |

## Typical flow

1. Run `bookmark list` or `bookmark show <key>` for codes.
2. `market-data prices --symbols ...` for live quotes.

Symbols are comma-separated and case-insensitive on input; stored upper-case.

See [database](setup.md#bookmark-database) for setup.