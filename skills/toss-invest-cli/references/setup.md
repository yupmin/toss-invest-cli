# Setup and troubleshooting

## Contents

- [Install](#install)
- [Credentials](#credentials)
- [Settings](#settings)
- [Bookmark database](#bookmark-database)
- [Errors](#errors)
- [IP allow list](#ip-allow-list)
- [Token](#token)
- [API version](#api-version)
- [Skill version](#skill-version)
- [Rate limits](#rate-limits)

## Install

Node.js 22 or later is required.

### CLI only (skill later)

Without `toss-invest-cli` on `PATH`, run it from GitHub with npx:

```sh
npx -y github:yupmin/toss-invest-cli --version
```

npm clones the repository and builds `dist/` during install (the `prepare` script), so the first run is slow; later runs reuse npx's cache. Pass any command in place of `--version`, from the folder that holds the user's `.env`. To keep `toss-invest-cli` on `PATH`, the user can run `npm install -g github:yupmin/toss-invest-cli`; that writes into their global npm folder, so do it only when they ask. `toss-invest-cli --version` prints the version in use.

### Skill only (CLI missing)

Install the skill copy the user already has (for example the repo's `skills/toss-invest-cli/` or a path from their agent harness). Follow [CLI preflight](../SKILL.md#0-cli-preflight-run-first): run `--version` first; when the CLI is missing, install it with npx or global npm as above before any other command.

### CLI first (install the skill from the package)

After the CLI is installed from npm/GitHub, install the bundled skill (same tree as the repo's `skills/toss-invest-cli/`):

```sh
toss-invest-cli skill install
```

Use `--agent claude`, `--agent cursor`, or `--agent agents` to limit targets; repeat `--agent` or omit it for all. Add `--project` to install under the current directory instead of the home folder. `skill status` compares installed copies to the CLI bundle; `skill path` prints the bundled source directory.

Typical harness paths (global; project uses the same folder names under the cwd):

| Harness | Directory |
| --- | --- |
| Claude Code | `~/.claude/skills/toss-invest-cli` |
| Cursor | `~/.cursor/skills/toss-invest-cli` |
| Codex / Agent Skills | `~/.agents/skills/toss-invest-cli` |

Re-run `skill install` after upgrading the CLI when `skill status` shows an older installed copy; use `--force` to overwrite without a version prompt failure.

## Credentials

The CLI reads `.env` from the **current working directory** and, before any command runs, creates `.state-dir/` (mode 0700) there. Configuration is per directory, not global: run every command from the folder that holds the user's `.env`. Values already set in the shell win over `.env`.

- `TOSS_INVEST_CLIENT_ID` and `TOSS_INVEST_CLIENT_SECRET` are required.
- `TOSS_INVEST_API_BASE_URL` is optional and defaults to `https://openapi.tossinvest.com` (OAuth token issue and every REST call use this origin).
- `TOSS_INVEST_DEFAULT_ACCOUNT`, `TOSS_INVEST_READ_ONLY` and `TOSS_INVEST_TIMEZONE` are optional (see [settings](#settings)).
- `TOSS_INVEST_DATABASE`, `TOSS_INVEST_SQLITE_PATH` and the `TOSS_INVEST_MYSQL_*` variables choose where bookmarks are stored (see [bookmark database](#bookmark-database)).

The user sets the credentials with `toss-invest-cli config init`, which prompts for the client ID, the secret (hidden as it is typed) and a time zone, and writes `.env` with mode 0600. Non-interactive form: `config init --client-id <id> --client-secret <secret> --timezone <IANA zone>` (omit a flag to keep the prompt for that value only). Output never includes the secret. It is interactive when flags are missing, so the user runs it, not you. `toss-invest-cli config show` prints every key with the secret masked, and warns when `.env` is missing.

Never read, print, copy or request secret values in chat, and never open, list or search `.env` or anything under `.state-dir/`; use `config show`. If a value is missing, ask the user to run `config init` locally.

## Settings

`config set <name> <value>` saves one setting to `./.env` and checks the value first; `config unset <name>` removes it.

| Name | Variable | Value |
| --- | --- | --- |
| `default-account` | `TOSS_INVEST_DEFAULT_ACCOUNT` | a positive `accountSeq` from `account` |
| `read-only` | `TOSS_INVEST_READ_ONLY` | `1` refuses orders, `0` allows them |
| `timezone` | `TOSS_INVEST_TIMEZONE` | an IANA zone such as `Asia/Seoul` |

Set `TOSS_INVEST_API_BASE_URL` in the shell or `./.env` when pointing the CLI at a local mock (for example `npx prism mock spec/openapi.json`) or a non-production host. `npm run test:mock` runs the same setup in CI. `config show` prints the variable or the default in use.

- Default account: `toss-invest-cli account --select-default-account` lets the user pick one interactively; `config set default-account <seq>` does the same non-interactively. Without it, account commands need `--account <seq>`. Change it only when the user asks.
- Read-only: orders are refused unless `TOSS_INVEST_READ_ONLY` is exactly `0` (unset counts as read-only). Never run `config set read-only`, and never set or export the variable yourself; when an order is refused for this reason, tell the user they can run `toss-invest-cli config set read-only 0`.
- Time zone: date-times in the output are shown in this zone (the system zone when unset). Calendar dates are not converted. It does not apply to input: calendar-date options (`transaction --from/--to`, `--until`) are KST dates, and date-time options (`--before`, `market-info exchange-rate --date-time`) need an explicit offset such as `2026-09-01T09:00:00+09:00`. A localized date-time can fall on a different day than the KST settlement date beside it.

## Bookmark database

Local brokerages and the bookmark symbol list share one database per working directory. With nothing configured it is the SQLite file `.state-dir/toss-invest.sqlite`; the user can switch to MySQL.

- `config database` (or `config database sqlite [--path <file>]`) creates the SQLite file and saves `TOSS_INVEST_DATABASE=sqlite` and `TOSS_INVEST_SQLITE_PATH` to `.env`. It asks nothing.
- `config database mysql` prompts for the host (`host` or `host:port`), user name, password (hidden) and database, tries to connect, and saves `TOSS_INVEST_DATABASE=mysql` and `TOSS_INVEST_MYSQL_HOST`, `_USERNAME`, `_PASSWORD` and `_DATABASE` only when the connection works. It is interactive and takes a password, so the user runs it, not you; never ask for the password in chat.
- `config database generate` creates the database tables that are missing (`brokerages`, `brokerage_items`, `bookmark_groups`, `bookmark_group_items`), migrates legacy portfolio tables when present, and checks the columns of existing tables. It prints `Created table <name>`, `Table <name> already exists and matches`, or `Table <name> already exists but differs:` followed by one line per column; differences exit 1, and nothing is altered. Running it again is safe.

The tables do not exist until `generate` runs once, so a first `brokerage` or `bookmark` command fails with `The database tables do not exist. Run \`toss-invest-cli config database generate\` first.` Running `generate` changes the user's database, so ask before you run it. When `generate` reports differences, show them to the user and let them decide whether to fix the columns or drop the tables; do not do either yourself.

Never open the SQLite file or connect to the MySQL database yourself, and never read or print the `TOSS_INVEST_MYSQL_PASSWORD` line. `config show` does not list the database settings; when they look wrong, ask the user to run `config database` again.

## Errors

An error prints one line on stderr and exits 1. API and network errors print `Error: <message> (code: ..., status: ..., requestId: ...)` (no status for `network-error`). Other CLI errors print `Error: <message>`. Usage errors from option parsing print `error: <message>`. Every failure exits 1; there is no other non-zero code.

| Message | Meaning |
| --- | --- |
| `The database tables do not exist. ...` | see [bookmark database](#bookmark-database) |
| `TOSS_INVEST_DATABASE must be sqlite or mysql ...`, `Missing MySQL settings (...)` | the user runs `config database` again |
| `Missing credentials (...)` | `.env` is missing or not in the current directory; the user runs `config init`, or you run from the right folder |
| `No account given. Pass --account ...` | no `--account` and no default brokerage account |
| `TOSS_INVEST_TIMEZONE is not an IANA time zone` | the user fixes it with `config set timezone <zone>` |
| `Refused: read-only mode ...` | orders are disabled; see [settings](#settings) |
| `Cannot ask for confirmation without a terminal. Pass --yes.` | an order without a TTY; follow the order flow in [orders](orders.md) |
| `Network request failed: ...` (code `network-error`) | no HTTP response; for an order write the outcome is unknown, see [orders](orders.md#exit-codes) |

Report the message and `requestId` to the user; do not try to repair credentials or files yourself.

## IP allow list

The Open API accepts calls only from IP addresses the user registered. An `HTTP 403` when the token is issued means this computer's public IP is not allowed: the user registers it in Toss Securities WTS under Settings > Open API > Allowed IP. You cannot do this for them. A 403 with code `forbidden` on another request means the client lacks permission for it.

## Token

The CLI issues an access token on demand and caches it in `.state-dir/token.json` (mode 0600), reusing it until 60 seconds before it expires. When the API answers 401 `expired-token` or `token-revoked`, the CLI issues a new token and retries the call once. It is a live credential, so never print, copy or commit it.

The API keeps one valid token per client: issuing a new one revokes the token of every other session using the same client. So do not run `auth issue-token --force` unless the user asks. `auth issue-token` without `--force` does nothing when a valid token exists, and prints the token masked when it issues one.

`toss-invest-cli auth purge-token` deletes the saved file; the next call issues a new token. The API has no revoke endpoint, so the old token stays valid on the server until it expires or is replaced.

## API version

`toss-invest-cli check-version` compares the version in the CLI's `spec/openapi.json` with the live OpenAPI document at `GET /openapi-docs/latest/openapi.json` on the same base URL as other API calls (`TOSS_INVEST_API_BASE_URL`, or production when unset). It prints `Spec is up to date (version ...)`, or `Spec version differs: local ..., live ...` and exits 1. It needs no credentials. A mismatch means a command or field may have changed: refreshing the spec (`npm run spec:update` in the project folder) is the maintainer's job, not a fix for the user's data. Run it when a response does not have the shape the help describes, and tell the user about a mismatch instead of guessing new field names.

## Skill version

The skill's `metadata.cli-version` names the CLI version it was written for; `metadata.min-cli-version` is the lowest CLI version this skill supports. `toss-invest-cli --version` prints the version in use. When `cli-version` and the running CLI differ, trust `--help` over this skill. Update an installed copy with `toss-invest-cli skill install` (or `--force` when versions differ); that writes into the user's agent configuration, so do it only when the user agrees.

## Rate limits

The API limits requests per second per Rate Limits Group; the CLI's command names follow those groups. The CLI does not throttle on its own: it retries a 429 for any method, up to 3 times, waiting `Retry-After` or backing off (1s, 2s, 4s plus jitter), then fails with code `rate-limit-exceeded`.

Respect the error: do not wrap commands in your own retry loop, avoid bursts of calls, and do not claim that retries guarantee availability.
