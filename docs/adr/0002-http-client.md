# 0002. Send every API call through one HTTP layer

- Status: Accepted
- Date: 2026-11-28

## Context

Every API call needs the same things: the base URL, error parsing, and rate-limit handling. The API limits requests per second and answers 429 with `Retry-After`. The official docs are the reference.

## Decision

- `spec/openapi.json` holds the official OpenAPI document and is committed. `npm run spec:update` refreshes it and prints the version change. `check-version` compares its `info.version` with the live spec and exits with code 1 when they differ.
- `src/http/send.ts` is the only code that calls `fetch`.
- Retry policy. A request is retried at most 3 times.

| Outcome | Retried methods | Wait |
| --- | --- | --- |
| 429 | All | `Retry-After`, else backoff |
| Network error, 502, 503, 504 | `GET` only | Backoff |
| Anything else | None | |

- Backoff is 1s, 2s, then 4s, plus jitter, as the docs recommend.
- A 429 means the server never ran the request, so retrying is safe for any method. After a 5xx the request may already have run, so a write is not retried. Retrying it could place an order twice.
- An error prints one line to stderr, `Error: <message> (code, status, requestId)`, and the CLI exits with code 1.

## Consequences

- Read commands survive short outages. Write commands fail fast, and the user decides whether to retry.
- The saved spec can fall behind the live API until someone refreshes it.

## Alternatives considered

| Option | Why not |
| --- | --- |
| Retry every method on 5xx | Can duplicate orders. |
| HTTP library (`axios`, `ky`) | `fetch` is enough. |
| Generated client from the spec | Too early, before we know which endpoints the CLI needs. |
