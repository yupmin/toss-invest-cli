# 0001. Store credentials in `.env` and state in `.state-dir` under the CLI root

- Status: Accepted
- Date: 2026-11-28

## Context

The Toss Invest API needs a Client ID and a Client Secret. The CLI also needs somewhere on disk to keep runtime state such as the access token. "CLI root" means the directory where the CLI runs.

## Decision

- `config init` prompts for the credentials and hides the secret as it is typed. It also asks for a time zone, with the system zone preselected (ADR 0005). It saves them to `<cli-root>/.env` as `TOSS_INVEST_CLIENT_ID`, `TOSS_INVEST_CLIENT_SECRET` and `TOSS_INVEST_TIMEZONE`. `TOSS_INVEST_` is a constant prefix.
- `.env` has mode `0600`. `init` changes only our keys and leaves other keys in place.
- `account --select-default-account` lists the accounts, lets the user pick one, and saves its `accountSeq` as `TOSS_INVEST_DEFAULT_ACCOUNT` in the same `.env`.
- `config set <name> <value>` saves one setting and `config unset <name>` removes it. The names are `default-account` (`TOSS_INVEST_DEFAULT_ACCOUNT`, a positive accountSeq), `read-only` (`TOSS_INVEST_READ_ONLY`, `1` or `0`, ADR 0006) and `timezone` (`TOSS_INVEST_TIMEZONE`, an IANA zone). A value is checked before it is written. The credentials are not settable this way, so they never appear in shell history.
- `config show` loads `.env` into the environment and then reads from the environment. A missing `.env` prints a warning.
- Secrets and tokens are masked on output.
  - Under 20 characters: only the last 8 show.
  - 20 characters or more: the first 8 and the last 8 show.
  - 8 characters or fewer: nothing shows.
- Before any command runs, the CLI creates `<cli-root>/.state-dir` with mode `0700` if it is missing.

## Consequences

- Configuration is per directory, not global.
- `.env` and `.state-dir/` are git-ignored.
- Rewriting `.env` drops its comments.
- Values already set in the shell win over `.env`.
- Secrets are stored in plain text. The file mode is the only protection.

## Alternatives considered

| Option | Why not |
| --- | --- |
| Global config in `~/.config` | The request was for the directory where the CLI runs. |
| OS keychain | Needs a native dependency and does not fit loading from env vars. |
