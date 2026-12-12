import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { setTimeout as delay } from 'node:timers/promises';
import type { Server } from 'node:http';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { listRegisteredCommandPaths, pathKey } from './command-registry.js';
import { startMockProxy } from './mock-proxy.js';
import { PRISM_E2E_CASES } from './prism-e2e-cases.js';

const root = resolve(import.meta.dirname, '../..');
const cli = join(root, 'dist', 'cli.js');
const mockSpec = join(root, 'spec', 'openapi.json');
const execFileAsync = promisify(execFile);

const baseEnv = {
  TOSS_INVEST_CLIENT_ID: 'mock-client-id',
  TOSS_INVEST_CLIENT_SECRET: 'mock-client-secret',
  TOSS_INVEST_DEFAULT_ACCOUNT: '1',
  TOSS_INVEST_READ_ONLY: '0',
} as const;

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
  const deadline = Date.now() + 60_000;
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

async function prepareWorkspace(port: number): Promise<{ dir: string; env: Record<string, string> }> {
  const dir = await mkdtemp(join(tmpdir(), 'toss-prism-'));
  const env = {
    ...baseEnv,
    TOSS_INVEST_API_BASE_URL: `http://127.0.0.1:${String(port)}`,
  };
  for (const args of [
    ['config', 'database', 'sqlite'],
    ['config', 'database', 'generate'],
    ['auth', 'issue-token'],
    ['bookmark', 'store', 'e2e', '--name', 'E2E'],
    ['bookmark', 'attach-item', 'e2e', '005930,AAPL'],
    ['brokerage', 'store', 'e2e', '--name', 'E2E', '--items', '005930'],
  ]) {
    const result = await runCli(dir, env, args);
    if (result.code !== 0) {
      throw new Error(`Workspace setup failed (${args.join(' ')}): ${result.stderr || result.stdout}`);
    }
  }
  return { dir, env };
}

function groupByTopLevel(keys: string[]): Map<string, string[]> {
  const groups = new Map<string, string[]>();
  for (const key of keys) {
    const top = key.split(' ')[0] ?? key;
    const list = groups.get(top) ?? [];
    list.push(key);
    groups.set(top, list);
  }
  return groups;
}

describe('Prism mock e2e', () => {
  let prism: ChildProcess | undefined;
  let proxyServer: Server | undefined;
  /** Public base URL for the CLI (`TOSS_INVEST_API_BASE_URL`): proxy serving spec doc + Prism. */
  let apiPort: number;
  let workDir: string | undefined;
  let workEnv: Record<string, string> | undefined;

  beforeAll(async () => {
    const prismPort = await freePort();
    prism = startPrism(prismPort);
    const proxy = await startMockProxy(prismPort, mockSpec);
    proxyServer = proxy.server;
    apiPort = proxy.port;
    await waitForPrism(apiPort, prism);
  }, 120_000);

  afterAll(async () => {
    await new Promise<void>((resolve, reject) => {
      if (proxyServer === undefined) {
        resolve();
        return;
      }
      proxyServer.close((error) => {
        if (error) {
          reject(error);
        } else {
          resolve();
        }
      });
    });
    if (prism?.exitCode === null) {
      prism.kill('SIGTERM');
      await delay(500);
    }
  });

  beforeEach(async () => {
    const workspace = await prepareWorkspace(apiPort);
    workDir = workspace.dir;
    workEnv = workspace.env;
  }, 120_000);

  afterEach(async () => {
    if (workDir !== undefined) {
      await rm(workDir, { recursive: true, force: true });
      workDir = undefined;
      workEnv = undefined;
    }
  });

  it('covers every registered CLI command with a Prism e2e case', () => {
    const registered = listRegisteredCommandPaths().map((path) => pathKey(path.segments));
    const missing = registered.filter((key) => PRISM_E2E_CASES[key] === undefined);
    expect(missing, `Add PRISM_E2E_CASES entries for: ${missing.join(', ')}`).toEqual([]);
  });

  for (const [top, keys] of [...groupByTopLevel(Object.keys(PRISM_E2E_CASES).sort())].sort(([a], [b]) =>
    a.localeCompare(b),
  )) {
    describe(top, () => {
      for (const key of keys.sort()) {
        const testCase = PRISM_E2E_CASES[key];
        if (testCase === undefined) {
          throw new Error(`Missing PRISM_E2E_CASES for ${key}`);
        }
        const title = key === top ? top : key.slice(top.length + 1);
        if (testCase.skip !== undefined) {
          it.todo(`${title}: ${testCase.skip}`);
          continue;
        }
        it(title, async () => {
          let dir: string;
          let env: Record<string, string>;
          const isolated = testCase.isolated === true;
          if (isolated) {
            dir = await mkdtemp(join(tmpdir(), 'toss-prism-isolated-'));
            env = {};
          } else {
            if (workDir === undefined || workEnv === undefined) {
              throw new Error('Workspace not prepared');
            }
            dir = workDir;
            env = workEnv;
          }
          try {
            for (const prepareArgs of testCase.prepare ?? []) {
              const prep = await runCli(dir, env, [...prepareArgs]);
              expect(prep.code, prep.stderr || prep.stdout).toBe(0);
            }
            const result = await runCli(dir, env, [...testCase.args]);
            testCase.assert(result);
          } finally {
            if (isolated) {
              await rm(dir, { recursive: true, force: true });
            }
          }
        }, 60_000);
      }
    });
  }
});