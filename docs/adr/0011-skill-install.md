# 0011. Agent skill install paths and bundled source

- Status: Accepted
- Date: 2026-12-12

## Context

Coding agents load skills from harness-specific directories. The toss-invest-cli repo ships `skills/toss-invest-cli/` for agents, and the CLI is installed separately (npx, global npm, or from a git checkout). Users may install the skill before the CLI or the CLI before the skill.

## Decision

- **Single source tree:** `skills/toss-invest-cli/` in the repository is copied verbatim for every install path. The npm package lists that directory under `files` beside `dist/` and `spec/`.
- **Version metadata:** `SKILL.md` frontmatter holds `metadata.cli-version` (skill written for) and `metadata.min-cli-version` (minimum CLI). `scripts/sync-skill-version.ts` sets both from `package.json` during `npm run build`.
- **Skill-first flow:** `SKILL.md` preflight requires `toss-invest-cli --version` before other CLI use; missing CLI or CLI below `min-cli-version` stops with install/upgrade guidance in `references/setup.md`.
- **CLI-first flow:** `toss-invest-cli skill install|status|path` copies or inspects the bundle. Targets:
  - Claude Code: `{home|cwd}/.claude/skills/toss-invest-cli` (Cursor harness mapping: [pstack Claude Code adapter](https://github.com/cursor/plugins/blob/main/pstack/docs/harness/claude-code.md))
  - Cursor: `{home|cwd}/.cursor/skills/toss-invest-cli`
  - Codex / Agent Skills: `{home|cwd}/.agents/skills/toss-invest-cli` (`codex` is an alias for `agents`; mattpocock-skills link script documents this layout)
- **Idempotency:** Re-install when installed `cli-version` equals the bundle is a no-op. A different installed version requires `--force` or fails with an explicit message.

## Consequences

- Published tarballs and git checkouts install the same skill content.
- Agents without the CLI rely on preflight instead of failing mid-command.
- Tests use temp `HOME` / project dirs; Prism e2e registers `skill` subcommands without calling the Open API.