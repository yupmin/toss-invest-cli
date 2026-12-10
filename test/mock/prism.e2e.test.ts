import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { setTimeout as delay } from 'node:timers/promises';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';

const root = resolve(import.meta.dirname, '../..');
const cli = join(root, 'dist', 'cli.js');
const mockSpec = join(root, 'spec', 'openapi.json');
const execFileAsync = promisify(execFile);

async function freePort(): Promise<number> {
  return new Promise((resolvePort, reject) => {
    const server = createServer();
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      if (address === null || typeof address === 'string') {
        server.close(() => {
          reject(new Error('Could not bind ephemeral port'));
        });
        return;
      }
      const { port } = address;
      server.close((error) => {
        if (error) {
          reject(error);
        } else {
          resolvePort(port);
        }
      });
    });
  });
}

async function waitForPrism(port: number, proc: ChildProcess): Promise<void> {
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    if (proc.exitCode !== null) {
      throw new Error(`Prism exited early with code ${String(proc.exitCode)}`);
    }
    try {
      const response = await fetch(`http://127.0.0.1:${String(port)}/api/v1/accounts`, {
        headers: { Authorization: 'Bearer mock-access-token' },
      });
      if (response.ok) {
        return;
      }
    } catch {
      // Prism still starting.
    }
    await delay(200);
  }
  throw new Error(`Prism did not become ready on port ${String(port)}`);
}

function startPrism(port: number): ChildProcess {
  const prismBin = join(root, 'node_modules', '.bin', 'prism');
  return spawn(prismBin, ['mock', '-h', '127.0.0.1', '-p', String(port), mockSpec], {
    cwd: root,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

async function runCli(
  cwd: string,
  env: Record<string, string>,
  args: string[],
): Promise<{ code: number; stdout: string; stderr: string }> {
  const merged = {
    ...Object.fromEntries(
      Object.entries(process.env).filter(([key]) => !key.startsWith('TOSS_INVEST_')),
    ),
    ...env,
  };
  try {
    const { stdout, stderr } = await execFileAsync(process.execPath, [cli, ...args], {
      cwd,
      env: merged,
    });
    return { code: 0, stdout, stderr };
  } catch (error) {
    const err = error as NodeJS.ErrnoException & { stdout?: string; stderr?: string };
    const code = typeof err.code === 'number' ? err.code : 1;
    return { code, stdout: err.stdout ?? '', stderr: err.stderr ?? '' };
  }
}

describe('Prism mock e2e', () => {
  let workDir: string | undefined;
  let prism: ChildProcess | undefined;
  let port: number;

  beforeAll(async () => {
    port = await freePort();
    prism = startPrism(port);
    await waitForPrism(port, prism);
  }, 60_000);

  afterAll(async () => {
    if (prism?.exitCode === null) {
      prism.kill('SIGTERM');
      await delay(500);
    }
  });

  afterEach(async () => {
    if (workDir !== undefined) {
      await rm(workDir, { recursive: true, force: true });
      workDir = undefined;
    }
  });

  it('runs account, asset, and market-data against the mock server', async () => {
    workDir = await mkdtemp(join(tmpdir(), 'toss-prism-'));
    const baseUrl = `http://127.0.0.1:${String(port)}`;
    const env = {
      TOSS_INVEST_CLIENT_ID: 'mock-client-id',
      TOSS_INVEST_CLIENT_SECRET: 'mock-client-secret',
      TOSS_INVEST_API_BASE_URL: baseUrl,
      TOSS_INVEST_DEFAULT_ACCOUNT: '1',
    };

    const token = await runCli(workDir, env, ['auth', 'issue-token']);
    expect(token.code).toBe(0);
    expect(token.stdout).toContain('Token saved to');
    expect(token.stdout).toContain('Token: eyJraWQi');

    const account = await runCli(workDir, env, ['account', '--format', 'json']);
    expect(account.code).toBe(0);
    expect(JSON.parse(account.stdout)).toEqual([
      { accountNo: '12345678901', accountSeq: 1, accountType: 'BROKERAGE' },
    ]);

    const asset = await runCli(workDir, env, ['asset', '--format', 'json']);
    expect(asset.code).toBe(0);
    const holdings = JSON.parse(asset.stdout) as { items: { symbol: string }[] };
    expect(holdings.items.map((item) => item.symbol)).toContain('005930');

    const prices = await runCli(workDir, env, [
      'market-data',
      'prices',
      '--symbols',
      '005930',
      '--format',
      'json',
    ]);
    expect(prices.code).toBe(0);
    const priceRows = JSON.parse(prices.stdout) as {
      symbol: string;
      lastPrice: string;
      currency: string;
    }[];
    expect(priceRows[0]).toEqual(
      expect.objectContaining({ symbol: '005930', lastPrice: '72000', currency: 'KRW' }),
    );
  }, 30_000);
});