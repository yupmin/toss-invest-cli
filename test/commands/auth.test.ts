import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApiContext } from '../../src/auth/client.js';
import { readStoredToken } from '../../src/auth/token.js';
import { createAuthCommand } from '../../src/commands/auth.js';
import { ENV_KEYS } from '../../src/config/env.js';
import { ensureStateDir } from '../../src/config/state-dir.js';
import { fakeHttp, json } from '../support/fake-http.js';

const TOKEN = 'eyJhbGciOiJSUzI1NiJ9.payload.sig-WXYZ';

let dir: string;

function clearEnv(): void {
  for (const key of Object.values(ENV_KEYS)) {
    Reflect.deleteProperty(process.env, key);
  }
}

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'toss-auth-'));
  clearEnv();
});

afterEach(async () => {
  clearEnv();
  await rm(dir, { recursive: true, force: true });
});

async function run(args: string[], now = '2026-11-28T00:00:00.000Z') {
  const log = vi.spyOn(console, 'log').mockClear().mockImplementation(() => undefined);
  const warn = vi.spyOn(console, 'warn').mockClear().mockImplementation(() => undefined);
  const http = fakeHttp([json(200, { access_token: TOKEN, token_type: 'Bearer', expires_in: 86400 })]);
  await createAuthCommand({
    context: () => ({
      ...createApiContext(dir),
      now: () => new Date(now),
      http: http.deps,
    }),
    stateDir: () => ensureStateDir(dir),
  })
    .exitOverride()
    .parseAsync(args, { from: 'user' });
  return {
    out: log.mock.calls.map((call) => String(call[0])),
    err: warn.mock.calls.map((call) => String(call[0])),
    http,
  };
}

describe('auth issue-token', () => {
  it('issues a token, saves it, and prints it masked', async () => {
    process.env[ENV_KEYS.clientId] = 'client-1';
    process.env[ENV_KEYS.clientSecret] = 's3cr3t';

    const { out, http } = await run(['issue-token']);

    const path = join(dir, '.state-dir', 'token.json');
    expect(out).toEqual([
      `Token saved to ${path}`,
      'Expires at 2026-11-29T00:00:00.000Z',
      `Token: ${TOKEN.slice(0, 8)}${'*'.repeat(TOKEN.length - 16)}${TOKEN.slice(-8)}`,
    ]);
    expect(out.join('\n')).not.toContain(TOKEN);
    expect(http.requests).toHaveLength(1);
    expect(readStoredToken(join(dir, '.state-dir'))?.accessToken).toBe(TOKEN);
  });

  it('warns and keeps a valid saved token', async () => {
    process.env[ENV_KEYS.clientId] = 'client-1';
    process.env[ENV_KEYS.clientSecret] = 's3cr3t';
    await run(['issue-token']);

    const { out, err, http } = await run(['issue-token']);

    expect(http.requests).toHaveLength(0);
    expect(out).toEqual([]);
    expect(err).toEqual([
      'Warning: a valid token already exists (expires at 2026-11-29T00:00:00.000Z). Use --force to reissue.',
    ]);
  });

  it('reissues a valid saved token with --force', async () => {
    process.env[ENV_KEYS.clientId] = 'client-1';
    process.env[ENV_KEYS.clientSecret] = 's3cr3t';
    await run(['issue-token']);

    const { err, http } = await run(['issue-token', '--force']);

    expect(http.requests).toHaveLength(1);
    expect(err).toEqual([]);
  });

  it('reissues without --force when the saved token has expired', async () => {
    process.env[ENV_KEYS.clientId] = 'client-1';
    process.env[ENV_KEYS.clientSecret] = 's3cr3t';
    await run(['issue-token']);

    const { http } = await run(['issue-token'], '2026-11-30T00:00:00.000Z');

    expect(http.requests).toHaveLength(1);
  });

  it('tells the user to run config init when credentials are missing', async () => {
    await expect(run(['issue-token'])).rejects.toThrow('toss-invest-cli config init');
  });
});

describe('auth purge-token', () => {
  it('deletes the saved token', async () => {
    process.env[ENV_KEYS.clientId] = 'client-1';
    process.env[ENV_KEYS.clientSecret] = 's3cr3t';
    await run(['issue-token']);

    const { out, err } = await run(['purge-token']);

    const stateDir = join(dir, '.state-dir');
    expect(out).toEqual([`Token deleted: ${join(stateDir, 'token.json')}`]);
    expect(err).toEqual([]);
    expect(readStoredToken(stateDir)).toBeUndefined();
  });

  it('warns when there is no saved token, without needing credentials', async () => {
    const { out, err, http } = await run(['purge-token']);

    expect(out).toEqual([]);
    expect(err).toEqual(['Warning: no saved token to delete']);
    expect(http.requests).toHaveLength(0);
  });
});
