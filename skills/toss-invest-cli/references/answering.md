# Answering the user

Output can contain private financial information. Show what answers the request, in the user's language, and leave out the rest. Report numbers as returned; if you derive a figure (a sum, a percentage), say so. Do not turn the numbers into advice: no "you should sell", no judgement of the portfolio.

A number is only right for the scope it was calculated over, so check what a field covers before you put a label on it.

## Contents

- [Rates](#rates)
- [Amounts](#amounts)
- [Holdings summary vs. items](#holdings-summary-vs-items)
- [After-cost figures](#after-cost-figures)
- [USD with KRW](#usd-with-krw)
- [Price time](#price-time)
- [Fetch time](#fetch-time)
- [Transaction rows](#transaction-rows)

## Rates

Rates are fractions: `0.1516` means 15.16%.

## Amounts

Write a USD amount as `$` before the number (`$123`, `$1,234.56`) and a KRW amount as the number followed by `원` (`123원`, `1,850,000원`), in prose and in every table cell, never `USD 123`, `123 USD`, `₩123` or `123 KRW`. A note that all amounts are in dollars, or a unit in the column header, does not replace the symbol on each amount. Use thousands separators. A negative amount keeps the sign in front: `-$12.30`, `-5,000원`. The currency comes from the field (`krw`/`usd`, an item's `currency`, a bookmark's `currency`), not from the market a symbol trades in. Leave currency codes as they are inside commands and option values (`--currency KRW`).

## Holdings summary vs. items

At the top of `asset`, amounts are split by currency (`krw` for Korean stocks, `0` when there are none; `usd` for US stocks, `null` when there are none), but `profitLoss.rate` and `dailyProfitLoss.rate` are single figures for the whole account, converted to KRW at the current exchange rate. Do not present them as the return of the US stocks or of the Korean stocks alone.

- For one market, derive it from the same-currency summary amounts (`profitLoss.amount.usd` divided by `totalPurchaseAmount.usd`) and say it is derived.
- For one stock, use the `profitLoss.rate` of that item in `items` (`asset --symbol 005930` returns only that symbol). Item values are in the item's own `currency`.

## After-cost figures

`amountAfterCost` and `rateAfterCost` deduct taxes and commissions. Say which one you are quoting when the user asks about profit.

## USD with KRW

Show a USD amount together with its KRW value, keeping the original figure first, for example `$1,234.56 (약 1,850,000원)`. The dollar figure is the one the account actually holds, so neither replaces the other.

- Fetch the rate once per answer with `toss-invest-cli market-info exchange-rate --base USD --quote KRW` and multiply by `midRate` (the standard mid rate; `rate` is the buying rate that applies when exchanging).
- State the rate you used once, and that the KRW values are derived from a reference rate that can differ from the rate applied to a real order or exchange.
- For a past transaction, use that row's own `exchangeRate` (KRW per 1 USD) when it is not `null`, because the current rate would misstate what was received then. `--date-time <time with offset>` returns the rate at a past time; say when you used it instead.
- Per-share prices in a long table can stay in dollars only (still written `$356.03`); convert the amounts and totals the user will act on. Skip the conversion when the user asks for dollars only.

## Price time

`market-data prices --symbols <list>` returns `lastPrice` with a `timestamp`, the time of that data (`null` when there has been no trade). Outside trading hours or on a market holiday the value is the last one recorded, not a live quote, so give the time with the price ("as of ...") when it is not current. `market-info kr-calendar` and `market-info us-calendar` (`--date` for a day other than today) tell whether a market is open.

## Fetch time

Every answer built from CLI output is a snapshot. End it with when the data was fetched, for example `2026-11-21 14:05 KST 조회 기준`, using the current time in the CLI's time zone. See the [output contract](output.md#output-contract).

The responses carry no fetch time, so take it from the shell's `date` right after the command. The CLI's time zone is `TOSS_INVEST_TIMEZONE`, or the system zone when it is unset; `toss-invest-cli config show` names it (the `TOSS_INVEST_TIMEZONE` line) without calling the API. When it differs from the system zone, run `date` with that zone (`TZ=America/New_York date`).

Date-times in the output (`timestamp`, `transactionTime`, `validFrom` and the like) are already rewritten in that zone, so quote them as printed. Calendar dates (`YYYY-MM-DD`, such as `settlementDate`) stay KST days as the API sent them.

## Transaction rows

`transaction` rows (under `transactions`) are not fills or orders, so say that a count is a count of transaction rows. These points come from the official spec:

- `--from` and `--to` are KST dates matched against `settlementDate`, not the trade time. "This year" therefore means settled (or due to settle) this year; say so. A `transactionTime` shown in another zone can fall on a different day than its `settlementDate`.
- `settled: false` marks a trade that has not settled yet. Only `BUY` and `SELL` rows can be unsettled; their `settlementDate` is the expected date, and `transactionTime`, `filledPrice` and `exchangeRate` are `null`. Use `settled`, not the date, to tell them apart, and mention unsettled rows when they are part of a count or total. Unsettled rows come first in the list.
- `transactionTime` is when a settled row was processed (for a trade, the settlement), not when the order was placed or filled.
- `isCancellation: true` is a cancellation of an earlier transaction: the row keeps the original `transactionType`, the original row is not listed, and the money moved the other way. Do not count it as a trade; report it separately.
- Use `netAmount` for the settled amount instead of recalculating it from `amount`, `commission` and `tax`. Amounts are unsigned; the direction comes from `transactionType`.
- A page can hold fewer rows than `--limit`, or none, and still have more after it: check `hasNext` and pass `nextCursor` as `--cursor` before totalling ([pagination](output.md#pagination)).
- Rows carry `symbol` but no name. Use `stock get --symbols` when the answer should show names.
