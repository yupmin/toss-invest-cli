import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

export const STATE_DIR_NAME = '.state-dir';

const DIR_MODE = 0o700;

export function stateDirPath(dir: string): string {
  return join(dir, STATE_DIR_NAME);
}

export function ensureStateDir(dir: string): string {
  const path = stateDirPath(dir);
  mkdirSync(path, { recursive: true, mode: DIR_MODE });
  return path;
}
