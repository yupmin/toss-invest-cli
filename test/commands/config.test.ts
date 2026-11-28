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
function fakePrompts(answers: string[], zone?: string) {
  const asked: string[] = [];
  const offered: { choices: string[]; initial: string }[] = [];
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
  const select = (message: string, choices: string[], initial: string): Promise<string> => {
    asked.push(message);
    offered.push({ choices, initial });
    return Promise.resolve(zone ?? initial);
  };
  const prompt: ConfigDeps['prompt'] = { input: ask, password: ask, select };
  return { prompt, asked, rejections, offered };
}

async function run(args: string[], answers: string[] = [], zone?: string) {
  const log = vi.spyOn(console, 'log').mockClear().mockImplementation(() => undefined);
  const warn = vi.spyOn(console, 'warn').mockClear().mockImplementation(() => undefined);
  const prompts = fakePrompts(answers, zone);
  const command = createConfigCommand({
    cwd: () => dir,
    prompt: prompts.prompt,
    systemTimeZone: () => 'Asia/Seoul',
  });
  for (const each of [command, ...command.commands]) {
    each.exitOverride().configureOutput({ writeErr: () => undefined });
  }
  await command.parseAsync(args, { from: 'user' });
  return {
    out: log.mock.calls.map((call) => String(call[0])),
    err: warn.mock.calls.map((call) => String(call[0])),
    ...prompts,
  };
}

describe('config init', () => {
  it('prompts for the credentials and the time zone and writes a private .env', async () => {
    const result = await run(['init'], ['my-id', 'my-secret-1234']);

    expect(result.asked).toEqual(['Client ID:', 'Client Secret:', 'Time zone (system: Asia/Seoul):']);
    expect(await readFile(join(dir, '.env'), 'utf8')).toBe(
      "TOSS_INVEST_CLIENT_ID='my-id'\nTOSS_INVEST_CLIENT_SECRET='my-secret-1234'\nTOSS_INVEST_TIMEZONE='Asia/Seoul'\n",
    );
    expect((await stat(join(dir, '.env'))).mode & 0o777).toBe(0o600);
    expect(result.out).toEqual([
      `Wrote credentials and TOSS_INVEST_TIMEZONE=Asia/Seoul to ${join(dir, '.env')}`,
    ]);
  });

  it('offers the IANA zones and UTC with the system zone preselected', async () => {
    const result = await run(['init'], ['my-id', 'my-secret-1234'], 'Europe/London');

    const offer = result.offered[0];
    expect(offer?.initial).toBe('Asia/Seoul');
    expect(offer?.choices).toEqual(expect.arrayContaining(['Asia/Seoul', 'America/New_York', 'UTC']));
    expect(await readFile(join(dir, '.env'), 'utf8')).toContain("TOSS_INVEST_TIMEZONE='Europe/London'");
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
      'TOSS_INVEST_DEFAULT_ACCOUNT: (not set)',
      'TOSS_INVEST_READ_ONLY: (not set), orders refused',
      'TOSS_INVEST_TIMEZONE: Asia/Seoul',
    ]);
  });

  it('fully masks a secret of eight characters or fewer', async () => {
    await run(['init'], ['my-id', 'abcd']);

    const result = await run(['show']);

    expect(result.out).toEqual([
      'TOSS_INVEST_CLIENT_ID: my-id',
      'TOSS_INVEST_CLIENT_SECRET: ****',
      'TOSS_INVEST_DEFAULT_ACCOUNT: (not set)',
      'TOSS_INVEST_READ_ONLY: (not set), orders refused',
      'TOSS_INVEST_TIMEZONE: Asia/Seoul',
    ]);
  });

  it('warns when .env is missing and reports unset values', async () => {
    const result = await run(['show']);

    expect(result.err).toEqual([`Warning: .env not found in ${dir}`]);
    expect(result.out).toEqual([
      'TOSS_INVEST_CLIENT_ID: (not set)',
      'TOSS_INVEST_CLIENT_SECRET: (not set)',
      'TOSS_INVEST_DEFAULT_ACCOUNT: (not set)',
      'TOSS_INVEST_READ_ONLY: (not set), orders refused',
      'TOSS_INVEST_TIMEZONE: (not set), using system Asia/Seoul',
    ]);
  });

  it('reads values present only in the process environment', async () => {
    process.env[ENV_KEYS.clientId] = 'env-id';
    process.env[ENV_KEYS.clientSecret] = 'env-secret-9876';
    process.env[ENV_KEYS.defaultAccount] = '3';
    process.env[ENV_KEYS.timeZone] = 'UTC';
    process.env[ENV_KEYS.readOnly] = '0';

    const result = await run(['show']);

    expect(result.err).toHaveLength(1);
    expect(result.out).toEqual([
      'TOSS_INVEST_CLIENT_ID: env-id',
      'TOSS_INVEST_CLIENT_SECRET: *******ret-9876',
      'TOSS_INVEST_DEFAULT_ACCOUNT: 3',
      'TOSS_INVEST_READ_ONLY: 0',
      'TOSS_INVEST_TIMEZONE: UTC',
    ]);
  });
});

describe('config set and unset', () => {
  const env = () => readFile(join(dir, '.env'), 'utf8');

  it('saves and removes each setting, keeping other keys', async () => {
    await writeFile(join(dir, '.env'), "TOSS_INVEST_CLIENT_ID='my-id'\n");

    const set = await run(['set', 'default-account', '2']);
    await run(['set', 'read-only', '0']);
    await run(['set', 'timezone', 'America/New_York']);

    expect(set.out).toEqual([`Saved TOSS_INVEST_DEFAULT_ACCOUNT=2 to ${join(dir, '.env')}`]);
    expect(await env()).toBe(
      "TOSS_INVEST_CLIENT_ID='my-id'\nTOSS_INVEST_DEFAULT_ACCOUNT='2'\n" +
        "TOSS_INVEST_READ_ONLY='0'\nTOSS_INVEST_TIMEZONE='America/New_York'\n",
    );
    expect((await stat(join(dir, '.env'))).mode & 0o777).toBe(0o600);

    const unset = await run(['unset', 'read-only']);
    await run(['unset', 'timezone']);
    await run(['unset', 'timezone']);

    expect(unset.out).toEqual([`Removed TOSS_INVEST_READ_ONLY from ${join(dir, '.env')}`]);
    expect(await env()).toBe("TOSS_INVEST_CLIENT_ID='my-id'\nTOSS_INVEST_DEFAULT_ACCOUNT='2'\n");
  });

  it('rejects an unknown name or an invalid value without writing', async () => {
    const bad = [
      [['set', 'client-secret', 'x'], 'Allowed choices are default-account, read-only, timezone'],
      [['set', 'default-account', '0'], 'positive integer'],
      [['set', 'read-only', 'true'], 'must be 1'],
      [['set', 'timezone', 'Mars/Base'], 'IANA time zone'],
      [['unset', 'client-id'], 'Allowed choices'],
    ] as const;
    for (const [args, message] of bad) {
      await expect(run([...args])).rejects.toThrow(message);
    }
    await expect(env()).rejects.toThrow('ENOENT');
  });
});
