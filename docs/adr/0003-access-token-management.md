# 0003. Cache the access token in `.state-dir/token.json`

- Status: Accepted
- Date: 2026-11-28

## Context

Tokens come from `POST /oauth2/token` using the client credentials grant. There is no refresh token. Each client has one valid token at a time, so issuing a new token revokes the old one.

## Decision

- The token is saved with its expiry and its client ID in `<cli-root>/.state-dir/token.json`, mode `0600`. The file name is fixed so that the secret token never appears in a file name.
- `auth issue-token` shows a warning and does not reissue when a valid token for the current client already exists. `--force` always reissues. Output shows the token masked, as in ADR 0001.
- `auth purge-token` deletes the saved token file. The API has no revoke endpoint, so the token stays valid on the server until it expires or is replaced.
- API calls reuse the saved token. A new token is issued when either of these happens:
  - The token expires within 60 seconds.
  - The API returns 401 `expired-token` or `token-revoked`. The call is then retried once.

## Consequences

- Issuing a token revokes the token held by any other session that uses the same client.
- Other 401 codes are shown to the user and do not trigger a new token.

## Alternatives considered

| Option | Why not |
| --- | --- |
| The token as the file name | Leaks the secret through directory listings. |
| Keep the token in memory only | Every run would issue a token and revoke other sessions. |
| `issue-token` always reissues | Revokes a working token for no reason. |
