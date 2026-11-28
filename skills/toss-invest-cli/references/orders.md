# Orders and conditional orders

Order and conditional-order commands change a real account. Read this whole page before running one.

## Contents

- [Authorization](#authorization)
- [Read-only mode](#read-only-mode)
- [Confirm and send](#confirm-and-send)
- [Cancelling](#cancelling)
- [After creation or cancellation](#after-creation-or-cancellation)
- [Pre-order checklist](#pre-order-checklist)
- [Order rules](#order-rules)
- [Guards that need the user](#guards-that-need-the-user)
- [Exit codes](#exit-codes)

## Authorization

Create, modify or cancel only when the user has authorized that specific operation and supplied the necessary details (symbol, side, quantity or amount, order type, price). A request to look at an account is not permission to trade.

When a required order detail or a consequential choice is missing or ambiguous, ask before building the command. A silently chosen default can turn the request into a different order.

- **Offer the real choices.** Describe the applicable options in plain language with their practical differences (buy or sell, limit or market, the time-in-force values for that market), using a multiple-choice input when available. Offer only combinations that the command's help and the market support.
- **Ask for values as values.** A price, quantity or expiration date is something the user states; do not invent options for it.
- **Ask once.** Group related missing details into one question when practical, and reuse choices already made while preparing the same order.
- **Do not carry choices between orders.** An order type, time-in-force or conditional-order choice from an earlier, separate order does not apply to a new one unless the user says to reuse it.
- **Ordinary or conditional.** When a request for a "reservation" does not say whether it means a limit order or a conditional order, explain both and ask.

After the choices are supplied, still show the exact command and obtain approval for it ([confirm and send](#confirm-and-send)).

Each order needs its own approval. Approving one order does not approve the next, and a general instruction such as "trade for me", "buy whenever it drops" or "manage my portfolio" authorizes no order: do not build or run a loop, schedule or script that places, modifies or cancels orders without the user approving each command. Explain that every order goes through the approval below. Never choose the symbol, side, quantity or price for the user; that would be investment advice.

The writes are `order create|modify|cancel` and `conditional-order create|modify|cancel`. Before it fills, an order can be cancelled with `order cancel <orderId>` and a conditional order with `conditional-order cancel <conditionalOrderId>`. A filled order cannot be undone.

## Read-only mode

The CLI is read-only by default: unless `TOSS_INVEST_READ_ONLY` is exactly `0`, every order and conditional-order write fails with `Refused: read-only mode` and exit code 1, before any question and without calling the API. Unset counts as read-only, and so does any value other than `0`. Reads still work.

Only `TOSS_INVEST_READ_ONLY=0` unlocks orders, and that switch belongs to the user: it is their guard against an order they did not intend. Do not set it yourself, whether by prefixing a command, exporting it, editing `.env` or running `config set read-only 0` (which the refusal message suggests), even when the user asks you to "just place it". When an order is refused for this reason, tell the user that read-only mode is on and that, if they want orders enabled, they can run `toss-invest-cli config set read-only 0` themselves in the folder that holds their `.env` (or set `TOSS_INVEST_READ_ONLY=0` in their own environment). `config unset read-only` returns to the default.

`toss-invest-cli config show` prints the current `TOSS_INVEST_READ_ONLY` value. When it is not `0`, tell the user together with the proposed command that it cannot be sent until they enable orders; otherwise they approve a command that is then refused.

## Confirm and send

The CLI has no preview or dry-run. On a terminal an order command prints a one-line summary (such as `BUY 10 005930 at LIMIT 70000 on accountSeq 1. Send?`) and waits for y/N, default no. Without a terminal, which is how you run it, the command fails with `Cannot ask for confirmation without a terminal. Pass --yes.` unless `--yes` is given. So the approval happens in the conversation:

1. Build the command from the options in its `--help`. Reuse help already checked in this conversation; consult `--help` for unfamiliar or uncertain options. Path parameters are positional (`order cancel <orderId>`).

   ```sh
   toss-invest-cli order create --account 1 --symbol 005930 --side BUY --order-type LIMIT --quantity 10 --price 70000
   ```

   Conditional orders take `--first-*` and `--second-*` options; see [conditional orders](conditional-orders.md#building-the-request).
2. Show the user the exact command, without `--yes`, and a plain summary of what it will do: account, symbol, side, quantity or amount, order type, price, time in force, and for a conditional order the trigger prices and expiration date. Add what you found in the [pre-order checklist](#pre-order-checklist).
3. Only after the user approves that exact command, run it with `--yes` appended and nothing else changed. If any option has to change, show the new command and ask again rather than adjusting it yourself.

Never add `--yes` before that approval, never add `--confirm-high-value` on your own, and never run a command the user has not seen.

Name the account in the command with `--account <seq>` (or `-a`) so the user sees which one it is; without it the CLI uses `TOSS_INVEST_DEFAULT_ACCOUNT`, and fails with a hint when neither is set.

`--client-order-id <id>` is an idempotency key (at most 36 letters, digits, `-` or `_`). The CLI does not generate one and the server does not either. Including one in the command you show makes a resend within 10 minutes safe after an unknown outcome ([exit codes](#exit-codes)). Only `order create` and `conditional-order create` take one; `order modify`, `conditional-order modify` and both `cancel` commands do not.

## Cancelling

Cancellation is a write: it needs the user's request for that specific order, the exact command and their approval, like any other. Take the ID from the `OPEN` list rather than from memory, and show which order it is (symbol, side, quantity, price) next to the command.

```sh
toss-invest-cli order cancel '<orderId>' --account 1
toss-invest-cli conditional-order cancel '<conditionalOrderId>' --account 1
```

When the user does not say which order ("cancel my order"), read both `OPEN` lists, ordinary and conditional, before asking anything:

- One open order: show it and the cancel command; the user's approval of that command is the approval.
- Several: list them and ask which one. Do not cancel them all on a request for one, and do not pick.
- None: say that there is nothing to cancel, with the account and the retrieval time. A filled or closed order cannot be cancelled; you may offer today's closed orders, but do not read them unasked.

`order cancel` sends an empty JSON object (`{}`) and its result carries an `orderId` that the spec says is newly issued and differs from the original. `conditional-order cancel` is a `DELETE` without a body; it prints nothing on stdout and `Done.` on stderr. Cancelling a conditional order does not cancel an order it has already placed; that one needs `order cancel` ([conditional orders](conditional-orders.md#modifying-and-cancelling)).

## After creation or cancellation

Report the write result first, then show what the account looks like now. Use the same account as the write, state it and the retrieval time, and present ordinary and conditional orders with the statuses the API returned.

**After a creation**, show the account's open orders, without symbol or date filters. `order-history list --status OPEN` returns every open order in one response (`--cursor` and `--limit` do not apply). The conditional list is one page: when `$.hasNext` is true, read the next page with `--cursor` set to `$.nextCursor`.

```sh
toss-invest-cli order-history list --account 1 --status OPEN
toss-invest-cli conditional-order-history list --account 1 --status OPEN --limit 100
```

**After a cancellation**, the proof is that the order is no longer open, so read the same `OPEN` list (ordinary or conditional, whichever was cancelled) and confirm the ID is gone. Do not page through the closed history to find it: an account can hold hundreds of closed orders, and the answer does not need them.

- For a cancelled ordinary order you may add today's closed orders with `toss-invest-cli order-history list --account 1 --status CLOSED --from 2026-11-21 --limit 100` (today's date in KST) to show its final status. That is one page; say that the list covers only that day and only what the page returned.
- A cancelled conditional order does not appear under `CLOSED`: that filter returns completed and expired conditional orders only ([statuses](conditional-orders.md#statuses)). Its absence from `OPEN` is the confirmation; do not report a missing `CLOSED` entry as a problem.
- A cancellation that has just been accepted may still be in the `OPEN` list for a moment, for example as `PENDING_CANCEL`. Report what the list says rather than assuming.

If a list cannot be retrieved, say which part is missing; do not call the list complete and do not retry the write. For an uncertain write outcome, follow the [exit-code guidance](#exit-codes) instead of claiming success.

## Pre-order checklist

Before you show the command, check what the account and the market allow, and tell the user about anything that would make the order fail.

- Run the checks that apply to the request (the buy check or the sell check, not both). They are independent reads and can run in parallel.
- Write each one out as its own command rather than generating them from a shell loop over a list of arguments: shells split words differently (zsh does not split an unquoted variable), so a loop can pass several options as one argument and fail.
- Reuse a recent check only when its account, symbol, market and time still apply. Do not treat a stale or failed check as current.

| Check | Applies to | Command |
| --- | --- | --- |
| Enough cash | Buy | `toss-invest-cli order-info buying-power --account 1 --currency KRW` (or `USD`) |
| Enough shares | Sell | `toss-invest-cli order-info sellable-quantity --account 1 --symbol 005930` |
| Current price | Market orders and every conditional order | `toss-invest-cli market-data prices --symbols 005930` |
| Commission that will apply | All | `toss-invest-cli order-info commissions --account 1` |
| Trading warnings or halts on the stock | All | `toss-invest-cli stock warnings 005930` |
| Whether the market is open that day | All | `toss-invest-cli market-info kr-calendar --date 2026-11-23` (or `us-calendar`) |
| Upper and lower price limits | Korean limit orders | `toss-invest-cli market-data price-limit --symbol 005930` |

Each `order-info commissions` row is the `commissionRate` for one `marketCountry` between its `startDate` and `endDate` (KST dates; a `null` end date means no end, and US rows have a `null` start date). Rates are fractions (`0.00015` is 0.015%). When the order could fill after the `endDate`, as a conditional order can, say that the response does not show the rate after that date rather than quoting the current one as certain.

Report what you found next to the command. If a check shows a problem (not enough cash, a warning, a closed market, a price outside the limits), say so; whether to go ahead is the user's decision.

## Order rules

Before asking or sending, the CLI checks only what needs no server: enum values, number and date formats, a limit price with `LIMIT` and never with `MARKET`, exactly one of `--quantity` and `--amount` on `order create`, and which `--first-*`/`--second-*` options a conditional-order type takes. A failed check exits 1 and sends nothing. The server checks the rest (tick size, trading hours, allowed side combinations). These rules come from the official Open API spec.

**New orders (`order create`)**

- `--order-type LIMIT` needs `--price`; `MARKET` must not have one.
- Korean prices are whole won and must fit the tick size. US prices are dollars: up to 4 decimal places below $1, 2 decimal places from $1 (extra digits are cut off).
- `--quantity` is a whole number, except for US market sell orders, which accept up to 6 decimal places. A fractional sell is accepted only from the regular-session open until one hour before the close.
- `--amount` (dollars to spend instead of a quantity) is only for US market orders, with the same session window; it is how fractional buys are placed. It cannot be combined with `--quantity`.
- `--time-in-force`: `DAY` (default), `CLS` for US limit orders at the close, `OPG` for Korean orders at the open.
- `--client-order-id` is at most 36 characters (letters, digits, `-`, `_`) and protects against a duplicate for 10 minutes.

**Modifying an order (`order modify <orderId>`)**

- `--order-type` is required. `--price` only with `LIMIT`.
- Korean orders need `--quantity` (a positive whole number). US orders cannot change the quantity: cancel and place a new order instead.
- The result carries a new `orderId`; use it from then on.

**Conditional orders**: the rules for `conditional-order` commands are in [conditional orders](conditional-orders.md). Read that page too before creating, modifying or cancelling one.

## Guards that need the user

- **High-value orders**: an order of 100,000,000 KRW or more is rejected by the server (`confirm-high-value-required`) unless the command has `--confirm-high-value`; the CLI does not check the amount itself, and `--yes` does not set the flag. Orders of 3,000,000,000 KRW or more are rejected regardless (`max-order-amount-exceeded`). Tell the user the amount and add the flag only when they say so, then show the changed command for approval.
- **Modify to market**: `order modify <orderId> --order-type MARKET` turns a limit order into a market order, whose fill price is not fixed. The CLI does not warn about it; point it out to the user next to the command.

## Exit codes

| Code | Meaning | What to do |
| --- | --- | --- |
| 0 | Success | Report the result. |
| 1 | Any error: an API error response, a network error, an invalid option, a missing account, a read-only refusal, or a missing `--yes` without a terminal | Read the message on stderr. API and network errors print `Error: <message> (code: ..., status: ..., requestId: ...)`. Errors the CLI raises itself (read-only refusal, missing account, missing `--yes` without a terminal, invalid combinations) print `Error: <message>`, and invalid or missing options print commander's `error: ...` line. Usage, account and read-only errors happen before the API is called, so nothing was sent: fix the command and ask again, or see [Read-only mode](#read-only-mode). For a network error or a 5xx on a write, see below. |

There are no other exit codes, so decide from the message whether a write may have reached the server.

**Outcome unknown.** A write that fails with a network error (`code: network-error`) or a 5xx status may or may not have been processed. The CLI never retries writes on these, and you must not resend blindly either: a second send can place a second order. Read the `OPEN` list first (`order-history list --status OPEN`, or `conditional-order-history list --status OPEN`): a new order that was processed is in it, and a cancellation that was processed has left it. Report what you find and let the user decide.

- When a new order is not in the list and the user wants it sent again: if the original command had `--client-order-id` and less than 10 minutes have passed, rerun the identical command with the same ID after the user approves, so the server returns the earlier result instead of placing a second order. Without that key a resend is a new order: show the command and ask again.
- A modification or cancellation has no such key: when the order is still open and unchanged, show the command and ask again before sending it a second time.

Two failures on a write are known to be unprocessed, and the CLI already handles them:

- `401` with `expired-token` or `token-revoked`: the CLI issues a new token and resends once by itself.
- `429`: the server did not run the request. The CLI waits (`Retry-After`, else backoff) and retries up to 3 times; an error that still reports 429 means nothing was placed. It may be run again later if the user still wants it.

A `403` on token issuance means the calling IP is not allowed; see [setup](setup.md#ip-allow-list). Nothing was sent.
