# 0010. Configurable Open API base URL

- Status: Accepted
- Date: 2026-12-10

## Context

Developers need to point the CLI at a mock or staging host without changing code. OAuth token issue and every REST call share one Open API origin.

## Decision

- `TOSS_INVEST_API_BASE_URL` overrides the default `https://openapi.tossinvest.com` when set in the process environment or `./.env`.
- `loadApiBaseUrl(cwd)` resolves the value once per `createApiContext` and passes it to `send` as `baseUrl`.
- Unset keeps production. Values must be `http` or `https` URLs without embedded credentials; a trailing slash is stripped.

## Consequences

- Local mocks (for example Stoplight Prism against committed `spec/openapi.json`) and alternate deployments work with the same credential and token flow.
- `npm run test:mock` starts Prism on that spec and runs one e2e case per registered CLI command (with documented skips for interactive or production-only commands).
- `check-version` and `npm run spec:update` still target production unless callers pass a custom `http` dependency in tests.