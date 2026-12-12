import { Command, InvalidArgumentError } from 'commander';
import pkg from '../../package.json' with { type: 'json' };
import { assertBundledSkillPresent, bundledSkillDir } from '../skill/bundle.js';
import {
  AGENT_IDS,
  defaultSkillPaths,
  type AgentId,
  UNIQUE_AGENT_IDS,
  type SkillPaths,
} from '../skill/agents.js';
import { installSkill, skillStatus, type InstallScope } from '../skill/install.js';
import { addOutputOptions, formatResult, type OutputOptions } from '../output/format.js';

export interface SkillDeps {
  paths: () => SkillPaths;
  cliVersion: string;
  isTTY: () => boolean;
}

function parseAgent(value: string, previous: AgentId[]): AgentId[] {
  if (value === 'all') {
    return [...UNIQUE_AGENT_IDS];
  }
  const id = value as AgentId;
  if (!AGENT_IDS.includes(id)) {
    throw new InvalidArgumentError(
      `unknown agent ${value}; use one of: all, ${AGENT_IDS.join(', ')}`,
    );
  }
  return [...previous, id];
}

function scopeFromProject(project: boolean): InstallScope {
  return project ? 'project' : 'global';
}

const defaultDeps: SkillDeps = {
  paths: defaultSkillPaths,
  cliVersion: pkg.version,
  isTTY: () => process.stdout.isTTY,
};

export function createSkillCommand(deps: SkillDeps = defaultDeps): Command {
  const skill = new Command('skill').description(
    'Install or inspect the bundled toss-invest-cli agent skill',
  );

  skill
    .command('path')
    .description('Print the bundled skill directory shipped with this CLI')
    .option('--json', 'print JSON { "path": "..." }')
    .action(async (options: { json?: boolean }) => {
      const path = await assertBundledSkillPresent();
      if (options.json === true) {
        console.log(JSON.stringify({ path, cliVersion: deps.cliVersion }));
        return;
      }
      console.log(path);
    });

  addOutputOptions(
    skill
      .command('status')
      .description('Show installed skill version vs the CLI bundle')
      .option(
        '-a, --agent <name>',
        'agent harness (repeatable; default: all)',
        parseAgent,
        [] as AgentId[],
      )
      .option('--project', 'check project-local paths instead of global'),
  ).action(async (options: OutputOptions & { agent: AgentId[]; project?: boolean }) => {
    const paths = deps.paths();
    const scope = scopeFromProject(options.project === true);
    const rows = await skillStatus(options.agent, scope, paths);
    const payload = {
      cliVersion: deps.cliVersion,
      bundledSkillDir: bundledSkillDir(),
      scope,
      rows,
    };
    const text = formatResult(payload, options, deps.isTTY());
    console.log(text);
  });

  skill
    .command('install')
    .description('Copy the bundled skill into agent skill directories')
    .option(
      '-a, --agent <name>',
      'agent harness (repeatable; default: all)',
      parseAgent,
      [] as AgentId[],
    )
    .option('--project', 'install under the current project instead of the home directory')
    .option('--force', 'overwrite when an older or different version is already installed')
    .option('--dry-run', 'print what would be copied without writing files')
    .action(
      async (options: { agent: AgentId[]; project?: boolean; force?: boolean; dryRun?: boolean }) => {
        const paths = deps.paths();
        const scope = scopeFromProject(options.project === true);
        try {
          const results = await installSkill({
            agents: options.agent,
            scope,
            force: options.force === true,
            dryRun: options.dryRun === true,
            paths,
          });
          for (const result of results) {
            console.log(`${result.target.agent} (${result.target.scope}): ${result.message}`);
            console.log(`  ${result.target.path}`);
          }
        } catch (error) {
          console.error(error instanceof Error ? error.message : String(error));
          process.exitCode = 1;
        }
      },
    );

  return skill;
}