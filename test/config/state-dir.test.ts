import { chmodSync, mkdirSync, mkdtempSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ensureStateDir, STATE_DIR_NAME } from '../../src/config/state-dir.js';

function freshDir(): string {
  return mkdtempSync(join(tmpdir(), 'toss-state-'));
}

describe('ensureStateDir', () => {
  it('creates the state dir with mode 0700 when missing', () => {
    const dir = freshDir();
    const path = ensureStateDir(dir);
    expect(path).toBe(join(dir, STATE_DIR_NAME));
    const stat = statSync(path);
    expect(stat.isDirectory()).toBe(true);
    expect(stat.mode & 0o777).toBe(0o700);
  });

  it('leaves an existing state dir untouched', () => {
    const dir = freshDir();
    const path = join(dir, STATE_DIR_NAME);
    mkdirSync(path);
    chmodSync(path, 0o755);
    ensureStateDir(dir);
    expect(statSync(path).mode & 0o777).toBe(0o755);
  });
});
