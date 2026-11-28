# Conditional orders

A conditional order watches a stock's price and places an order when the trigger price is reached. Everything in [orders](orders.md) applies to it as well: authorization, read-only mode, showing the command and getting approval before `--yes`, the pre-order checklist and the exit codes. This page adds what is specific to `conditional-order` commands. The rules come from the official Open API spec (`spec/openapi.json`).

## Building the request

```sh
# SINGLE: when the price reaches 80, buy 1 share with a limit order at 80
toss-invest-cli conditional-order create --symbol AAPL --type SINGLE --quantity 1 --order-type LIMIT --expire-date 2026-12-31 --first-side BUY --first-trigger 80 --first-price 80
# OCO: sell at 119.5 when the price reaches 120, or at 89.5 when it reaches 90; the other condition is cancelled
toss-invest-cli conditional-order create --symbol AAPL --type OCO --quantity 1 --order-type LIMIT --expire-date 2026-12-31 --first-side SELL --first-trigger 120 --first-price 119.5 --second-side SELL --second-trigger 90 --second-price 89.5
# OTO: buy at 80 when the price reaches 80; after that buy fills, sell at 100 when the price reaches 100
toss-invest-cli conditional-order create --symbol AAPL --type OTO --quantity 1 --order-type LIMIT --expire-date 2026-12-31 --first-side BUY --first-trigger 80 --first-price 80 --second-side SELL --second-trigger 100 --second-price 100
# Modify: the whole order again, with the ID as a positional argument and without --symbol
toss-invest-cli conditional-order modify '<conditionalOrderId>' --type SINGLE --quantity 1 --order-type LIMIT --expire-date 2026-12-31 --first-side BUY --first-trigger 78 --first-price 78
```

These are the commands you show the user. Run one only after the user approves that exact command, and then with `--yes` added; without a terminal the CLI refuses to send it otherwise ([orders](orders.md)). Add `-a <accountSeq>` when the order is not for the default account.

Each condition maps to three options: `--first-side` is `first.orderSide`, `--first-trigger` is `first.triggerPrice`, `--first-price` is `first.orderPrice` (`--second-*` likewise).

- Required: `--symbol` (create only), `--type` (`SINGLE`, `OCO` or `OTO`), `--quantity` (shared by both conditions), `--order-type` (`LIMIT` or `MARKET`), `--expire-date` (`YYYY-MM-DD`, at most one year ahead) and the first condition.
- `SINGLE` watches one condition. `OCO` watches both and cancels the other when one is met. `OTO` starts watching the second condition after the first one fills.
- The `--second-*` options are left out for `SINGLE` and required for `OCO` and `OTO`.
- Each condition needs its side and its trigger. With `--order-type LIMIT` it also needs its price (`--first-price`, `--second-price`); with `MARKET` it must not have one. `OCO` and `OTO` accept `LIMIT` only.
- `OCO` is two sell conditions: the `first` trigger price is above the current price and the `second` below it (take profit and stop loss). `OTO` is a buy (`first`) followed by a sell (`second`).
- Each order price (`--first-price`, `--second-price`) must fit the tick size. Korean prices are whole won on the tick of their price band (for example 100 won between 50,000 and 200,000). US prices are dollars on a 0.0001 tick below $1 and 0.01 from $1. A price off the tick is rejected with `400 invalid-request`, and the error data gives `tickSize` and `nearestPrices`.
- `--client-order-id <id>` (create only) is an idempotency key: at most 36 characters of letters, digits, `-` and `_`. The spec says a repeat with the same value does not create a second conditional order.
- `--confirm-high-value` is for orders of 100,000,000 KRW or more; the server decides. Add it only when the user says so ([orders](orders.md)).

Before sending, the CLI checks only that each condition has both its side and its trigger, that the prices match `--order-type`, and that `SINGLE` has no second condition while `OCO` and `OTO` have one. It does not check the `LIMIT`-only rule for `OCO`/`OTO`, the side combinations or the trigger prices against the current price; the server rejects those. Check them yourself before showing the command, rather than letting the server find them.

## What to tell the user

For a conditional order, compare the trigger price with the current price (`toss-invest-cli market-data prices --symbols AAPL`) and tell the user where it stands (a sell trigger already below the current price, for instance), because that decides how soon the condition can be met. Give the price with its `timestamp` ([price time](answering.md#price-time)).

- `MARKET` sends a market order when the trigger price is reached, so the trigger price is not the fill price; the fill can be better or worse. Say this when the user chooses `MARKET`.
- The condition is watched only while the market trades: Korean stocks during the KRX regular session, US stocks in every tradable session.
- `--expire-date` is a calendar date; the order expires if the condition has not been met by then. The spec does not state the time of day or time zone at which that date ends, so do not promise one. For a US stock, where the date boundary matters, tell the user this when you show the command.
- When the user names a day for a US stock ("until Monday"), that day's US sessions run into the next calendar date in KST (`toss-invest-cli market-info us-calendar --date 2026-12-07` gives the sessions). Whether the named date covers them is exactly what the spec leaves open, so before showing the command give the session hours and ask whether they want that date or the following one. The date is a detail of the order; do not choose it for them.

## Statuses

| Status | Meaning |
| --- | --- |
| `WATCHING` | Waiting for the condition |
| `PAUSED` | Paused |
| `ORDERING` | Condition met, the order is being created |
| `ORDERED` | The order was created |
| `COMPLETED` | Finished |
| `EXPIRED` | The expiration date passed without the condition being met |
| `HOLDING` | Only on a condition (`first.status`, `second.status`): the second condition of an `OTO`, waiting for the first to fill |
| `CANCELED` | Only on a condition: the other side of an `OCO` that completed, cancelled automatically |

`conditional-order-history list --status OPEN` returns the first four statuses and `--status CLOSED` returns `COMPLETED` and `EXPIRED`. A `CANCELED` condition inside a completed `OCO` is the normal outcome, not an error. The list also includes conditional orders registered in the Toss app; tell them apart by `type`, there is no type filter. It prints one page (`$.conditionalOrders`); continue with `--cursor <nextCursor>` while `hasNext` is `true` ([pagination](output.md#pagination)).

```sh
toss-invest-cli conditional-order-history list --status OPEN
toss-invest-cli conditional-order-history get '<conditionalOrderId>'
```

When a condition has placed its order, `triggeredOrderId` on that condition is the ordinary order's ID: look it up with `toss-invest-cli order-history get '<triggeredOrderId>'`.

## Modifying and cancelling

```sh
toss-invest-cli conditional-order cancel '<conditionalOrderId>'
```

- `conditional-order modify` replaces the whole order: give every condition you want to keep, not only the change. It has no `--symbol`, and `--type` may switch the type (for example `SINGLE` to `OCO`). The server cancels the old order and creates a new one, so use the `conditionalOrderId` in the response from then on; the old ID stops working.
- Only a `WATCHING` or `PAUSED` conditional order can be modified; others are refused with `422 modify-restricted`, and a `WATCHING` one can be refused while its condition is being evaluated. For an `ORDERED` conditional order, cancel it and create a new one.
- Cancelling a conditional order does not cancel an order it has already placed; that one is cancelled with `toss-invest-cli order cancel '<triggeredOrderId>'`, which needs its own approval.
- A successful cancel returns no body: nothing on stdout and `Done.` on stderr.
- A conditional order the user cancelled is not listed under `CLOSED`; confirm it through `OPEN` ([after creation or cancellation](orders.md#after-creation-or-cancellation)).
