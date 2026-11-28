# 0006. Ask before sending an order

- Status: Accepted
- Date: 2026-11-29

## Context

`order` and `conditional-order` (`create`, `modify` and `cancel`) act on real money, and a sent order cannot be taken back. The CLI does not retry them after a 5xx (ADR 0002), but a typo in `--quantity` or `--price` still goes through.

## Decision

- The CLI is read-only by default. Unless `TOSS_INVEST_READ_ONLY` is exactly `0`, these commands fail before the question and call nothing. Unset counts as `1`, and so does any other value. `config set read-only 0` allows orders, and `config unset read-only` returns to the default.
- Before sending, these commands print one line, such as `BUY 10 005930 at LIMIT 70000 on accountSeq 1. Send?`, and wait for a yes. The default answer is no. On no, nothing is sent and the command prints `Not sent.`
- `--yes` skips the question, for scripts.
- Without a terminal on stdin and without `--yes`, the command fails before calling the API.
- Checks that need no server run before the question. Everything else, such as tick size, trading hours and which sides OCO and OTO allow, is left to the API.
  - Numbers are in the API's decimal form.
  - A limit price is given with `LIMIT` and never with `MARKET`: `--price` for `order`, `--first-price` and `--second-price` for `conditional-order`.
  - `order create`: exactly one of `--quantity` and `--amount`.
  - `conditional-order`: `--first-side` and `--first-trigger` always, and the `--second-*` options only for `OCO` and `OTO`.
- `--confirm-high-value` is the API's own flag for orders of 100,000,000 KRW or more. `--yes` does not set it.
- `--client-order-id` passes through. The CLI does not generate one.

## Consequences

- A fresh setup cannot place an order. Allowing orders takes a deliberate `config set read-only 0` or `TOSS_INVEST_READ_ONLY=0`.
- A script must pass `--yes`, so a pipe never places an order by accident.
- `order-history`, `order-info` and `conditional-order-history` only read, so they do not ask.

## Alternatives considered

| Option | Why not |
| --- | --- |
| Writable by default, `READ_ONLY=1` to opt in | A new user could place a real order before knowing the flag exists. |
| Treat `false` or `no` as writable | Only one spelling turns the guard off, so a typo keeps it on. |
| No confirmation | One typo places a real order. |
| Generate `clientOrderId` on every call | Order calls are retried only after a 429, when the server never ran them, so it would guard nothing. A user who retries by hand can pass their own. |
| Let `--yes` also set `confirmHighValueOrder` | The API asks for that flag on purpose. One switch should not silence both checks. |
