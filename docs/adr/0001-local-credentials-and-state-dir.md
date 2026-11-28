# 0001. Store credentials in `.env` and state in `.state-dir` under the CLI root

- Status: Accepted
- Date: 2026-11-28

## Context

The CLI calls the Toss Invest API, which needs a Client ID and a Client Secret. Users need one command to enter them and one to check what is configured. The CLI will also keep runtime state such as tokens and caches, which needs a place on disk.

"CLI root" in this document means the directory where the user runs the CLI (`process.cwd()`).

## Decision

### Credentials

- `config init` prompts for the Client ID and the Client Secret. The secret prompt hides input.
- The values go to `<cli-root>/.env` as `TOSS_INVEST_CLIENT_ID` and `TOSS_INVEST_CLIENT_SECRET`.
- `TOSS_INVEST_` is the constant `ENV_PREFIX`. Every key name is built from `ENV_KEYS` in `src/config/env.ts`, and no key string is hardcoded anywhere else.
- `.env` is mode `0600`. If the file already existed with a looser mode, `init` tightens it.
- `init` merges into an existing `.env`. Only our keys change and other keys stay. Running it twice produces the same file.
- `config show` loads `.env` with `process.loadEnvFile` and then reads from `process.env`, so values set only in the environment also show. A missing `.env` prints a warning and the command continues. The secret is masked as `***` followed by its last 4 characters. A secret of 4 characters or fewer shows only `***`.

### State directory

- Before any command action runs, the CLI creates `<cli-root>/.state-dir` with mode `0700` if it is missing. It does this through a commander `preAction` hook.
- `--help` and `--version` do not create the directory, because they exit without running an action.
- An existing directory is left untouched, and its mode does not change.

## Consequences

- Credentials and state are scoped per directory. Running the CLI in a different folder gives a different configuration. This keeps projects separate, but users who expect one global config will be surprised.
- Both `.env` and `.state-dir/` are in `.gitignore`.
- When `init` rewrites `.env`, `#` comments and the original formatting are lost.
- Variables already set in the shell win over `.env`, which is the default behaviour of `process.loadEnvFile`.
- The secret is stored in plain text. The only protection is the file mode. Moving it to the OS keychain would need a new ADR.

## Alternatives considered

| Option | Why not |
| --- | --- |
| Global config at `~/.config/toss-invest-cli` | The request asked for the directory where the CLI runs. |
| OS keychain (`keytar` and similar) | Needs a native dependency and does not fit with env-var loading. |
| Overwrite `.env` entirely | Destroys keys the user added for other tools. |
