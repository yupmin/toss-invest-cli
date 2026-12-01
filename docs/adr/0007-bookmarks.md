# 0007. Keep bookmarks as named lists of stock codes in `.state-dir`

- Status: Accepted; storage and `show` superseded by [ADR 0008](0008-bookmark-database.md)
- Date: 2026-11-29

## Context

Users want named lists of stock codes. The Open API has no watchlist, so the CLI stores them locally beside other per-directory state (ADR 0001).

## Decision

- Subcommands: `list`, `store`, `update`, `destroy`, `show`, `attach-item`, `detach-item` (storage and `show` format: ADR 0008).
- Keys: letters, digits, `_`, and `-` only; reject path-like keys before touching storage.
- Items: uppercase stock codes matching `/^[A-Z0-9.-]+$/`.
- `attach-item` and `update --items` validate with `GET /api/v1/stocks` (up to 200 symbols per request). `attach-item` skips unknown codes with a warning; `update --items` fails without changing data if any code is invalid. Other bookmark commands need no credentials.
- `store` fails when the key already exists.
- `destroy` requires `--yes` (no interactive prompt); missing `--yes` exits 1 with a fixed message.
- Duplicate attach or detach of a missing code: stderr warning, no data change, exit 0.

## Consequences

- Bookmarks are per CLI root, like other configuration.
- Concurrent edits without locking were allowed here; ADR 0008 adds transactions.