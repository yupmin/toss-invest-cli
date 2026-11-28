# 0006. Ask before sending an order

- Status: Accepted
- Date: 2026-11-29

## Context

`order create`, `order modify` and `order cancel` act on real money, and a sent order cannot be taken back. The CLI does not retry them after a 5xx (ADR 0002), but a typo in `--quantity` or `--price` still goes through.

## Decision

- Before sending, the three commands print one line, such as `BUY 10 005930 at LIMIT 70000 on accountSeq 1. Send?`, and wait for a yes. The default answer is no. On no, nothing is sent and the command prints `Not sent.`
- `--yes` skips the question, for scripts.
- Without a terminal on stdin and without `--yes`, the command fails before calling the API.
- Checks that need no server run before the question: exactly one of `--quantity` and `--amount`, `--price` with `LIMIT` and never with `MARKET`, and numbers in the API's decimal form. Everything else, such as tick size and trading hours, is left to the API.
- `--confirm-high-value` is the API's own flag for orders of 100,000,000 KRW or more. `--yes` does not set it.
- `--client-order-id` passes through. The CLI does not generate one.

## Consequences

- A script must pass `--yes`, so a pipe never places an order by accident.
- `order-history` and `order-info` only read, so they do not ask.

## Alternatives considered

| Option | Why not |
| --- | --- |
| No confirmation | One typo places a real order. |
| Generate `clientOrderId` on every call | Order calls are retried only after a 429, when the server never ran them, so it would guard nothing. A user who retries by hand can pass their own. |
| Let `--yes` also set `confirmHighValueOrder` | The API asks for that flag on purpose. One switch should not silence both checks. |
