import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { bundledSkillDir } from '../../src/skill/bundle.js';
import { installSkill, skillStatus } from '../../src/skill/install.js';
import { parseSkillMetadata } from '../../src/skill/metadata.js';

let home: string;
let project: string;

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), 'toss-skill-home-'));
  project = await mkdtemp(join(tmpdir(), 'toss-skill-proj-'));
});

afterEach(async () => {
  await rm(home, { recursive: true, force: true });
  await rm(project, { recursive: true, force: true });
});

describe('installSkill', () => {
  it('installs to project claude path', async () => {
    const results = await installSkill({
      agents: ['claude'],
      scope: 'project',
      force: false,
      dryRun: false,
      paths: { homeDir: home, cwd: project },
    });
    expect(results).toHaveLength(1);
    expect(results[0]?.state).toBe('installed');
    const skillMd = await readFile(join(project, '.claude', 'skills', 'toss-invest-cli', 'SKILL.md'), 'utf8');
    expect(parseSkillMetadata(skillMd).cliVersion).toBeDefined();
  });

  it('is a no-op when the same version is already installed', async () => {
    const paths = { homeDir: home, cwd: project };
    await installSkill({
      agents: ['cursor'],
      scope: 'project',
      force: false,
      dryRun: false,
      paths,
    });
    const second = await installSkill({
      agents: ['cursor'],
      scope: 'project',
      force: false,
      dryRun: false,
      paths,
    });
    expect(second[0]?.state).toBe('skipped');
  });

  it('refuses overwrite without --force when versions differ', async () => {
    const target = join(project, '.agents', 'skills', 'toss-invest-cli');
    await mkdir(target, { recursive: true });
  const bundled = await readFile(join(bundledSkillDir(), 'SKILL.md'), 'utf8');
    await writeFile(join(target, 'SKILL.md'), bundled.replace(/cli-version: "[^"]+"/, 'cli-version: "0.0.1"'));

    await expect(
      installSkill({
        agents: ['agents'],
        scope: 'project',
        force: false,
        dryRun: false,
        paths: { homeDir: home, cwd: project },
      }),
    ).rejects.toThrow(/--force/);
  });

  it('dry-run does not write files', async () => {
    await installSkill({
      agents: ['claude'],
      scope: 'global',
      force: false,
      dryRun: true,
      paths: { homeDir: home, cwd: project },
    });
    await expect(readFile(join(home, '.claude', 'skills', 'toss-invest-cli', 'SKILL.md'))).rejects.toThrow();
  });

  it('status reports missing and current', async () => {
    const paths = { homeDir: home, cwd: project };
    const missing = await skillStatus(['claude'], 'project', paths);
    expect(missing[0]?.state).toBe('missing');
    await installSkill({
      agents: ['claude'],
      scope: 'project',
      force: false,
      dryRun: false,
      paths,
    });
    const current = await skillStatus(['claude'], 'project', paths);
    expect(current[0]?.state).toBe('current');
  });
});