# 0003. Cache the access token in `.state-dir/token.json`

- Status: Accepted
- Date: 2026-11-28

## Context

Tokens come from `POST /oauth2/token` (client credentials). There is no refresh token; a new token replaces the previous one for the same client.

## Decision

- Token, expiry, and client ID in `<cli-root>/.state-dir/token.json`, mode `0600`.
- `auth issue-token` warns and skips reissue when a valid token exists for the current client; `--force` always reissues. Output masks the token (ADR 0001).
- `auth purge-token` deletes the file only (no API revoke).
- API calls reuse the cached token. Issue a new token when:
  - expiry is within 60 seconds, or
  - the API returns 401 `expired-token` or `token-revoked` (retry the call once after reissue).

## Consequences

- Reissuing revokes the token in any other session using the same client.
- Other 401 codes are reported and do not trigger reissue.