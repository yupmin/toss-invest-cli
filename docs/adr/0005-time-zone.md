# 0005. Show date-times in `TOSS_INVEST_TIMEZONE`

- Status: Accepted
- Date: 2026-11-28

## Context

The API uses KST for calendar dates and `+09:00` on date-times. Users may want API output localized to another IANA zone.

## Decision

- Zones from `Intl.supportedValuesOf('timeZone')` plus `UTC` and the system zone (`Intl.DateTimeFormat().resolvedOptions().timeZone`, honoring `TZ`).
- `config init` offers that list with system default; saves `TOSS_INVEST_TIMEZONE` in `.env`.
- For API commands: unset or empty `TOSS_INVEST_TIMEZONE` → system zone. Invalid zone → API commands fail with a `config set timezone` hint. `config show` prints the raw value.
- Output: rewrite ISO 8601 date-times in `$.result` (with `Z` or offset) to `YYYY-MM-DDTHH:mm:ss[.sss]±HH:MM` in every format. Bare `YYYY-MM-DD` dates stay unchanged.
- `brokerage show` JSON / `--json-path`: localize `created-at` and `updated-at` only when `TOSS_INVEST_TIMEZONE` is set; when unset, keep stored UTC (`...Z`). Table/csv list items only (no those timestamps).
- Input: KST calendar dates (`transaction --from/--to`, `--until`) pass through unchanged.
- Input: date-time options need an explicit offset and pass through unchanged; `TOSS_INVEST_TIMEZONE` does not apply to input.

## Consequences

- A localized `transactionTime` can fall on a different calendar day than KST `settlementDate` beside it.
- The zone list follows the Node ICU version.
- Zone math uses `Intl` (Node 22; see ADR 0009 engines).