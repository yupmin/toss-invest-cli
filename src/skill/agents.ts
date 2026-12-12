import { homedir } from 'node:os';
import { join } from 'node:path';

export const SKILL_DIR_NAME = 'toss-invest-cli';

/** Supported agent harness ids for `skill install --agent`. */
export const AGENT_IDS = ['claude', 'cursor', 'agents', 'codex'] as const;
export type AgentId = (typeof AGENT_IDS)[number];

/** `codex` uses the same paths as `agents` (Agent Skills layout). */
export const UNIQUE_AGENT_IDS = ['claude', 'cursor', 'agents'] as const;

const RELATIVE_SKILL_ROOTS: Record<AgentId, string> = {
  claude: join('.claude', 'skills'),
  cursor: join('.cursor', 'skills'),
  agents: join('.agents', 'skills'),
  codex: join('.agents', 'skills'),
};

export function expandAgentIds(requested: AgentId[]): AgentId[] {
  const set = new Set<AgentId>();
  for (const id of requested) {
    if (id === 'codex') {
      set.add('agents');
    } else {
      set.add(id);
    }
  }
  return [...set];
}

export function skillRootForAgent(agent: AgentId, scope: 'global' | 'project', paths: SkillPaths): string {
  const relative = RELATIVE_SKILL_ROOTS[agent];
  if (scope === 'global') {
    return join(paths.homeDir, relative);
  }
  return join(paths.cwd, relative);
}

export function skillInstallPath(agent: AgentId, scope: 'global' | 'project', paths: SkillPaths): string {
  return join(skillRootForAgent(agent, scope, paths), SKILL_DIR_NAME);
}

export interface SkillPaths {
  homeDir: string;
  cwd: string;
}

export function defaultSkillPaths(): SkillPaths {
  return { homeDir: homedir(), cwd: process.cwd() };
}