# 0010. Configurable Open API base URL

- Status: Accepted
- Date: 2026-12-10

## Context

Developers need to point the CLI at a mock or staging host without changing code. OAuth token issue and every REST call share one Open API origin.

## Decision

- `TOSS_INVEST_API_BASE_URL` overrides the default `https://openapi.tossinvest.com` when set in the process environment or `./.env`.
- `loadApiBaseUrl(cwd)` resolves the value for `createApiContext`, `check-version` (`GET /openapi-docs/latest/openapi.json`), and any code that passes `baseUrl` to `send`.
- Unset keeps production. Values must be `http` or `https` URLs without embedded credentials; a trailing slash is stripped.

## Consequences

- Local mocks (for example Stoplight Prism against committed `spec/openapi.json`) and alternate deployments work with the same credential and token flow.
- `npm run test:mock` fronts Prism with a small proxy that serves `GET /openapi-docs/latest/openapi.json` from the committed spec file so `check-version` matches on the same base URL.
- `npm run spec:update` still uses production when `TOSS_INVEST_API_BASE_URL` is unset.