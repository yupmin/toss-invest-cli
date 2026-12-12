import { access } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const MODULE_DIR = dirname(fileURLToPath(import.meta.url));

/** npm package root (repo root in development, install root when published). */
export function cliPackageRoot(): string {
  const base = basename(MODULE_DIR);
  if (base === 'dist') {
    return join(MODULE_DIR, '..');
  }
  if (base === 'skill') {
    return join(MODULE_DIR, '..', '..');
  }
  return join(MODULE_DIR, '..');
}

/** Bundled agent skill source tree shipped beside `dist/`. */
export function bundledSkillDir(): string {
  return join(cliPackageRoot(), 'skills', 'toss-invest-cli');
}

export async function assertBundledSkillPresent(): Promise<string> {
  const dir = bundledSkillDir();
  await access(join(dir, 'SKILL.md'));
  return dir;
}