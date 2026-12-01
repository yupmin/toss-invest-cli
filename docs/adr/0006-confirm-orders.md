# 0006. Ask before sending an order

- Status: Accepted
- Date: 2026-11-29

## Context

`order` and `conditional-order` (`create`, `modify`, `cancel`) move real money. The HTTP layer does not retry writes after 5xx (ADR 0002).

## Decision

- Read-only by default: unless `TOSS_INVEST_READ_ONLY` is exactly `0`, order mutations fail before any API call. Unset or any other value means read-only. `config set read-only 0` allows orders; `config unset read-only` restores default.
- Before send: one confirmation line (default no); `Not sent.` on decline. `--yes` skips the prompt.
- Without a TTY on stdin and without `--yes`, fail before the API.
- Client-side checks before the prompt: API decimal numbers; limit prices via `LIMIT` / `--price` / `--first-price` / `--second-price`; `order create` takes exactly one of `--quantity` and `--amount`; `conditional-order` requires `--first-side` and `--first-trigger`, with `--second-*` only for `OCO` and `OTO`.
- `--confirm-high-value` is separate from `--yes`. `--client-order-id` passes through; the CLI does not generate one.

## Consequences

- New setups cannot place orders without explicit `read-only 0`.
- Scripts must pass `--yes` so pipes never confirm an order.
- Read-only command groups (`order-history`, `order-info`, `conditional-order-history`) never prompt.