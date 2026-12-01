# 0002. Send every API call through one HTTP layer

- Status: Accepted
- Date: 2026-11-28

## Context

Every API call shares base URL handling, error parsing, and rate limits. The API returns 429 with `Retry-After`.

## Decision

- `spec/openapi.json` is the committed OpenAPI spec. `npm run spec:update` refreshes it. `check-version` compares `info.version` to the live spec and exits 1 on mismatch.
- Only `src/http/send.ts` calls `fetch`.
- At most 3 retries per request.
  - 429: retry any method; wait `Retry-After` or exponential backoff (1s, 2s, 4s + jitter).
  - Network error or 502/503/504: retry `GET` only with the same backoff.
  - Other outcomes: no retry.
- Errors: one stderr line `Error: <message> (code, status, requestId)`; exit code 1.

## Consequences

- Reads survive brief outages; writes fail fast after non-retryable errors.
- The committed spec can lag the live API until refreshed.