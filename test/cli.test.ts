import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const root = resolve(import.meta.dirname, '..');
const tsx = join(root, 'node_modules', '.bin', 'tsx');
const cli = join(root, 'src', 'cli.ts');

let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'toss-cli-'));
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

async function runCli(args: string[]) {
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([key]) => !key.startsWith('TOSS_INVEST_')),
  );
  try {
    const { stdout, stderr } = await promisify(execFile)(tsx, [cli, ...args], { cwd: dir, env });
    return { code: 0, stdout, stderr };
  } catch (error) {
    const { code, stdout, stderr } = error as { code: number; stdout: string; stderr: string };
    return { code, stdout, stderr };
  }
}

describe('toss-invest-cli', () => {
  it('creates .state-dir with mode 0700 before running a command', async () => {
    const result = await runCli(['hello']);

    expect(result.code).toBe(0);
    expect((await stat(join(dir, '.state-dir'))).mode & 0o777).toBe(0o700);
  });

  it('prints one Error line on stderr and exits 1 when a command fails', async () => {
    const result = await runCli(['config', 'set', 'read-only', 'true']);

    expect(result).toEqual({
      code: 1,
      stdout: '',
      stderr: 'Error: read-only must be 1 (refuse orders) or 0 (allow orders).\n',
    });
  });

  it('refuses an order in a fresh setup without calling the API', async () => {
    const result = await runCli(
      ['order', 'cancel', 'o-1', '-a', '1', '-y'],
    );

    expect(result.code).toBe(1);
    expect(result.stderr).toContain('Refused: read-only mode');
  });

  it('registers one command per Rate Limits Group in ADR 0004', async () => {
    const adr = await readFile(join(root, 'docs/adr/0004-command-output-format.md'), 'utf8');
    const groups = [...adr.matchAll(/^\| `[A-Z_]+` \| `([a-z-]+)` \|/gm)].map((match) => match[1]);
    const help = (await runCli(['--help'])).stdout;
    const commands = [...help.split('Commands:')[1]?.matchAll(/^ {2}([a-z-]+)/gm) ?? []].map(
      (match) => match[1],
    );

    const withoutOperations = ['market-indicator-price'];
    const outOfScope = ['hello', 'config', 'check-version', 'brokerage', 'bookmark', 'skill', 'help'];
    const byName = (a: string | undefined, b: string | undefined) => (a ?? '').localeCompare(b ?? '');
    expect(commands.filter((name) => !outOfScope.includes(name ?? '')).sort(byName)).toEqual(
      groups.filter((name) => !withoutOperations.includes(name ?? '')).sort(byName),
    );
  });
});
