# 0001. Store credentials in `.env` and state in `.state-dir` under the CLI root

- Status: Accepted
- Date: 2026-11-28

## Context

The API needs a Client ID and Client Secret. The CLI also needs on-disk state (for example an access token). “CLI root” is the directory where the CLI runs.

## Decision

- `config init` prompts for credentials (secret masked), time zone with system default (ADR 0005), and writes `<cli-root>/.env` with prefix `TOSS_INVEST_`: `CLIENT_ID`, `CLIENT_SECRET`, `TIMEZONE`.
- `.env` mode `0600`. `init` updates only those keys and keeps other keys.
- `account --select-default-account` saves `TOSS_INVEST_DEFAULT_ACCOUNT` (positive `accountSeq`) in `.env`.
- `config set` / `config unset` for `default-account`, `read-only` (ADR 0006), and `timezone` only; values validated before write. Credentials are not settable via these commands.
- `config show` loads `.env` then prints from the environment; missing `.env` warns.
- Secrets on output: length ≤8 → all `*`; under 20 → last 8 visible; 20 or more → first and last 8 visible.
- Before any command, create `<cli-root>/.state-dir` with mode `0700` if missing.

## Consequences

- Configuration is per directory, not global.
- `.env` and `.state-dir/` are git-ignored.
- Rewriting `.env` drops comments.
- Shell environment overrides `.env`.
- Secrets are plain text in `.env`; file mode is the protection.