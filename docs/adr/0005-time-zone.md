# 0005. Show date-times in `TOSS_INVEST_TIMEZONE`

- Status: Accepted
- Date: 2026-11-28

## Context

The API works in KST. Calendar-date parameters such as `transaction --from` are KST dates, and date-time fields come back with `+09:00`. A user outside Korea wants to read date-times in their own zone.

## Decision

- The zone list comes from `Intl.supportedValuesOf('timeZone')`, the IANA data in the ICU that ships with Node. No package and no OS zoneinfo files.
  - ICU leaves out `UTC`, so the CLI adds it. It also adds the system zone in case ICU lists it under another name.
  - The system zone is `Intl.DateTimeFormat().resolvedOptions().timeZone`, which honors `TZ`.
- `config init` offers the list with the system zone preselected and saves the choice as `TOSS_INVEST_TIMEZONE` in `.env`.
- When `TOSS_INVEST_TIMEZONE` is unset, the system zone is used. A value that is not an IANA zone fails API commands with a hint to run `config set timezone`. `config show` prints the value as it is.
- Output: every ISO 8601 date-time string in `$.result` (with `Z` or an offset) is rewritten in the zone as `YYYY-MM-DDTHH:mm:ss[.sss]±HH:MM`, in every format. Calendar dates (`YYYY-MM-DD`) name a day, not an instant, and stay as the API sent them.
- `bookmark show` JSON (and `--json-path`) rewrites `created-at` and `updated-at` the same way when `TOSS_INVEST_TIMEZONE` is set. When it is unset, those fields stay as stored UTC (`...Z`). Table and CSV formats list items only and do not include those timestamps.
- Input: calendar-date options such as `transaction --from/--to` and `--until` are KST dates, as in the API, and pass through unchanged.
- Input: date-time options such as `--before` and `market-info exchange-rate --date-time` need an offset (`2026-09-01T09:00:00+09:00`) and pass through unchanged. The CLI does not guess a zone for them, so `TOSS_INVEST_TIMEZONE` does not apply to input.

## Consequences

- A date-time such as `transactionTime` can fall on a different day than the KST `settlementDate` and the `--from/--to` range beside it.
- The zone list follows the Node version. Old names such as `Asia/Calcutta` appear, and recently renamed zones may be missing.
- Zone math runs on `Intl.DateTimeFormat`. Node 22 has no `Temporal`, and `engines` allows Node 22.

## Alternatives considered

| Option | Why not |
| --- | --- |
| Read `/usr/share/zoneinfo` | Differs by OS; macOS and Windows keep it elsewhere or not at all. |
| A tz package (`tzdb`, `luxon`) | Adds a dependency for data Node already ships. |
| `Temporal` | Not in Node 22. |
| Convert `--from/--to` from the user's zone | A day in another zone overlaps two KST dates, so the range would widen. The filter is on the KST settlement date. |
| Convert calendar dates in output too | A settlement date is a day in KST, and moving it would claim a different day. |
