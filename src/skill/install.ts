import { access, cp, mkdir, rm } from 'node:fs/promises';
import { compareSemver, semverEq } from './version.js';
import {
  type AgentId,
  expandAgentIds,
  skillInstallPath,
  type SkillPaths,
  UNIQUE_AGENT_IDS,
} from './agents.js';
import { readSkillMetadataFromDir } from './metadata.js';
import { assertBundledSkillPresent } from './bundle.js';

export type InstallScope = 'global' | 'project';

export interface InstallTarget {
  agent: AgentId;
  scope: InstallScope;
  path: string;
}

export type InstallResultState = 'installed' | 'skipped' | 'dry-run' | 'would-force';

export interface InstallResult {
  target: InstallTarget;
  state: InstallResultState;
  installedVersion?: string;
  bundledVersion: string;
  message: string;
}

async function pathExists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

export function listInstallTargets(
  agents: AgentId[],
  scope: InstallScope,
  paths: SkillPaths,
): InstallTarget[] {
  const expanded = expandAgentIds(agents.length === 0 ? [...UNIQUE_AGENT_IDS] : agents);
  return expanded.map((agent) => ({
    agent,
    scope,
    path: skillInstallPath(agent, scope, paths),
  }));
}

export interface InstallOptions {
  agents: AgentId[];
  scope: InstallScope;
  force: boolean;
  dryRun: boolean;
  paths: SkillPaths;
}

export async function installSkill(options: InstallOptions): Promise<InstallResult[]> {
  const bundledDir = await assertBundledSkillPresent();
  const bundledMeta = await readSkillMetadataFromDir(bundledDir);
  const bundledVersion = bundledMeta.cliVersion;
  if (bundledVersion === undefined) {
    throw new Error('Bundled skill is missing metadata.cli-version in SKILL.md');
  }

  const targets = listInstallTargets(options.agents, options.scope, options.paths);
  const results: InstallResult[] = [];

  for (const target of targets) {
    const exists = await pathExists(joinSkill(target.path));
    let installedVersion: string | undefined;
    if (exists) {
      const installedMeta = await readSkillMetadataFromDir(target.path);
      installedVersion = installedMeta.cliVersion;
      if (installedVersion !== undefined && semverEq(installedVersion, bundledVersion)) {
        results.push({
          target,
          state: 'skipped',
          installedVersion,
          bundledVersion,
          message: `Already installed (${bundledVersion})`,
        });
        continue;
      }
      if (!options.force) {
        throw new Error(
          `Skill at ${target.path} is version ${installedVersion ?? 'unknown'}; bundled is ${bundledVersion}. Re-run with --force to overwrite.`,
        );
      }
    }

    if (options.dryRun) {
        results.push({
          target,
          state: exists ? 'would-force' : 'dry-run',
          ...(installedVersion !== undefined ? { installedVersion } : {}),
          bundledVersion,
          message: exists
            ? `Would overwrite with ${bundledVersion}`
            : `Would install ${bundledVersion}`,
        });
      continue;
    }

    await rm(target.path, { recursive: true, force: true });
    await mkdir(target.path, { recursive: true });
    await cp(bundledDir, target.path, { recursive: true, force: true });
    results.push({
      target,
      state: 'installed',
      ...(installedVersion !== undefined ? { installedVersion } : {}),
      bundledVersion,
      message: `Installed ${bundledVersion}`,
    });
  }

  return results;
}

export type StatusState = 'missing' | 'current' | 'older' | 'newer' | 'unknown';

export interface StatusRow {
  agent: AgentId;
  scope: InstallScope;
  path: string;
  installedVersion?: string;
  bundledVersion: string;
  state: StatusState;
}

export async function skillStatus(
  agents: AgentId[],
  scope: InstallScope,
  paths: SkillPaths,
): Promise<StatusRow[]> {
  const bundledDir = await assertBundledSkillPresent();
  const bundledMeta = await readSkillMetadataFromDir(bundledDir);
  const bundledVersion = bundledMeta.cliVersion ?? 'unknown';
  const targets = listInstallTargets(agents, scope, paths);
  const rows: StatusRow[] = [];

  for (const target of targets) {
    const skillFile = joinSkill(target.path);
    const exists = await pathExists(skillFile);
    if (!exists) {
      rows.push({
        agent: target.agent,
        scope: target.scope,
        path: target.path,
        bundledVersion,
        state: 'missing',
      });
      continue;
    }
    const installedMeta = await readSkillMetadataFromDir(target.path);
    const installedVersion = installedMeta.cliVersion;
    const state = compareStatusState(installedVersion, bundledVersion);
    rows.push({
      agent: target.agent,
      scope: target.scope,
      path: target.path,
      ...(installedVersion !== undefined ? { installedVersion } : {}),
      bundledVersion,
      state,
    });
  }
  return rows;
}

function joinSkill(dir: string): string {
  return `${dir}/SKILL.md`;
}

function compareStatusState(
  installedVersion: string | undefined,
  bundledVersion: string,
): StatusState {
  if (installedVersion === undefined || bundledVersion === 'unknown') {
    return 'unknown';
  }
  if (semverEq(installedVersion, bundledVersion)) {
    return 'current';
  }
  if (compareSemver(installedVersion, bundledVersion) < 0) {
    return 'older';
  }
  return 'newer';
}