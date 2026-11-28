import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createConfigCommand,
  type ConfigDeps,
  type Validate,
} from '../../src/commands/config.js';
import { ENV_KEYS } from '../../src/config/env.js';

let dir: string;

function clearEnv(): void {
  for (const key of Object.values(ENV_KEYS)) {
    Reflect.deleteProperty(process.env, key);
  }
}

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'toss-config-'));
  clearEnv();
});

afterEach(async () => {
  clearEnv();
  await rm(dir, { recursive: true, force: true });
});

/**
 * Behaves like an interactive prompt: offers each typed answer to `validate`
 * and resolves with the first one it accepts, recording the rejections.
 */
function fakePrompts(answers: string[]) {
  const asked: string[] = [];
  const rejections: string[] = [];
  const ask = (message: string, validate: Validate): Promise<string> => {
    asked.push(message);
    for (let answer = answers.shift(); answer !== undefined; answer = answers.shift()) {
      const result = validate(answer);
      if (result === true) return Promise.resolve(answer);
      rejections.push(result);
    }
    return Promise.reject(new Error(`no valid answer for ${message}`));
  };
  const prompt: ConfigDeps['prompt'] = { input: ask, password: ask };
  return { prompt, asked, rejections };
}

async function run(args: string[], answers: string[] = []) {
  const log = vi.spyOn(console, 'log').mockClear().mockImplementation(() => undefined);
  const warn = vi.spyOn(console, 'warn').mockClear().mockImplementation(() => undefined);
  const prompts = fakePrompts(answers);
  await createConfigCommand({ cwd: () => dir, prompt: prompts.prompt })
    .exitOverride()
    .parseAsync(args, { from: 'user' });
  return {
    out: log.mock.calls.map((call) => String(call[0])),
    err: warn.mock.calls.map((call) => String(call[0])),
    ...prompts,
  };
}

describe('config init', () => {
  it('prompts for both credentials and writes a private .env', async () => {
    const result = await run(['init'], ['my-id', 'my-secret-1234']);

    expect(result.asked).toEqual(['Client ID:', 'Client Secret:']);
    expect(await readFile(join(dir, '.env'), 'utf8')).toBe(
      "TOSS_INVEST_CLIENT_ID='my-id'\nTOSS_INVEST_CLIENT_SECRET='my-secret-1234'\n",
    );
    expect((await stat(join(dir, '.env'))).mode & 0o777).toBe(0o600);
    expect(result.out).toEqual([`Wrote credentials to ${join(dir, '.env')}`]);
  });

  it('re-asks when an answer is empty or contains a quote', async () => {
    const result = await run(['init'], ['', 'my-id', "it's", 'my-secret-1234']);

    expect(result.rejections).toHaveLength(2);
    expect(await readFile(join(dir, '.env'), 'utf8')).toContain(
      "TOSS_INVEST_CLIENT_SECRET='my-secret-1234'",
    );
  });

  it('keeps unrelated keys of an existing .env', async () => {
    await writeFile(join(dir, '.env'), 'OTHER=keep\n', { mode: 0o644 });

    await run(['init'], ['my-id', 'my-secret-1234']);

    expect(await readFile(join(dir, '.env'), 'utf8')).toContain("OTHER='keep'");
    expect((await stat(join(dir, '.env'))).mode & 0o777).toBe(0o600);
  });
});

describe('config show', () => {
  it('prints the client id and masks the secret from .env', async () => {
    await run(['init'], ['my-id', 'my-secret-1234']);

    const result = await run(['show']);

    expect(result.err).toEqual([]);
    expect(result.out).toEqual([
      'TOSS_INVEST_CLIENT_ID: my-id',
      'TOSS_INVEST_CLIENT_SECRET: ******ret-1234',
    ]);
  });

  it('fully masks a secret of eight characters or fewer', async () => {
    await run(['init'], ['my-id', 'abcd']);

    const result = await run(['show']);

    expect(result.out).toEqual([
      'TOSS_INVEST_CLIENT_ID: my-id',
      'TOSS_INVEST_CLIENT_SECRET: ****',
    ]);
  });

  it('warns when .env is missing and reports unset values', async () => {
    const result = await run(['show']);

    expect(result.err).toEqual([`Warning: .env not found in ${dir}`]);
    expect(result.out).toEqual([
      'TOSS_INVEST_CLIENT_ID: (not set)',
      'TOSS_INVEST_CLIENT_SECRET: (not set)',
    ]);
  });

  it('reads values present only in the process environment', async () => {
    process.env[ENV_KEYS.clientId] = 'env-id';
    process.env[ENV_KEYS.clientSecret] = 'env-secret-9876';

    const result = await run(['show']);

    expect(result.err).toHaveLength(1);
    expect(result.out).toEqual([
      'TOSS_INVEST_CLIENT_ID: env-id',
      'TOSS_INVEST_CLIENT_SECRET: *******ret-9876',
    ]);
  });
});
