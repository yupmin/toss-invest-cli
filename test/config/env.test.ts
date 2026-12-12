import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseEnv } from 'node:util';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  ENV_KEYS,
  loadBrokerageOutputTimeZone,
  loadReadOnly,
  loadTimeZone,
  maskSecret,
  writeEnv,
} from '../../src/config/env.js';
import { systemTimeZone } from '../../src/time/timezone.js';

const creds = { TOSS_INVEST_CLIENT_ID: 'my-id', TOSS_INVEST_CLIENT_SECRET: 'my-secret-1234' };

let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'toss-env-'));
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

async function readEnv(): Promise<string> {
  return readFile(join(dir, '.env'), 'utf8');
}

async function mode(): Promise<number> {
  return (await stat(join(dir, '.env'))).mode & 0o777;
}

describe('writeEnv', () => {
  it('creates a single-quoted .env readable only by the owner', async () => {
    writeEnv(dir, creds);

    expect(await readEnv()).toBe(
      "TOSS_INVEST_CLIENT_ID='my-id'\nTOSS_INVEST_CLIENT_SECRET='my-secret-1234'\n",
    );
    expect(await mode()).toBe(0o600);
  });

  it('keeps unrelated keys and tightens a pre-existing 0o644 file', async () => {
    await writeFile(
      join(dir, '.env'),
      "OTHER=keep\nTOSS_INVEST_CLIENT_ID=old\nQUOTED=\"it's\"\nMULTI='a\nb'\n",
      { mode: 0o644 },
    );
    expect(await mode()).toBe(0o644);

    writeEnv(dir, creds);

    expect(parseEnv(await readEnv())).toEqual({
      OTHER: 'keep',
      QUOTED: "it's",
      MULTI: 'a\nb',
      TOSS_INVEST_CLIENT_ID: 'my-id',
      TOSS_INVEST_CLIENT_SECRET: 'my-secret-1234',
    });
    expect(await mode()).toBe(0o600);
  });

  it('produces the same file when run twice', async () => {
    await writeFile(join(dir, '.env'), 'OTHER=keep\n');
    writeEnv(dir, creds);
    const first = await readEnv();

    writeEnv(dir, creds);

    expect(await readEnv()).toBe(first);
  });

  it.each(['', "it's", 'a\nb', 'a\rb'])(
    'rejects %j and leaves no file behind',
    async (bad) => {
      expect(() =>
        writeEnv(dir, { TOSS_INVEST_CLIENT_ID: 'id', TOSS_INVEST_CLIENT_SECRET: bad }),
      ).toThrow();
      await expect(stat(join(dir, '.env'))).rejects.toMatchObject({
        code: 'ENOENT',
      });
    },
  );
});

describe('maskSecret', () => {
  it('shows the first and last eight characters of 20 or more', () => {
    expect(maskSecret('abcdefgh1234ijklmnop')).toBe('abcdefgh****ijklmnop');
    expect(maskSecret('abcdefgh-1234-ijklmnop')).toBe('abcdefgh******ijklmnop');
  });

  it('shows only the last eight characters under 20', () => {
    expect(maskSecret('my-secret-1234')).toBe('******ret-1234');
    expect(maskSecret('abcdefghijklmnopqrs')).toBe('***********lmnopqrs');
  });

  it('hides secrets of eight characters or fewer entirely', () => {
    expect(maskSecret('12345678')).toBe('********');
    expect(maskSecret('ab')).toBe('**');
  });
});

describe('writeEnv merging', () => {
  it('adds a key next to the credentials without touching them', async () => {
    writeEnv(dir, creds);

    writeEnv(dir, { TOSS_INVEST_DEFAULT_ACCOUNT: '7' });

    expect(parseEnv(await readEnv())).toEqual({
      TOSS_INVEST_CLIENT_ID: 'my-id',
      TOSS_INVEST_CLIENT_SECRET: 'my-secret-1234',
      TOSS_INVEST_DEFAULT_ACCOUNT: '7',
    });
    expect(await mode()).toBe(0o600);
  });
});

describe('loadTimeZone', () => {
  afterEach(() => {
    Reflect.deleteProperty(process.env, ENV_KEYS.timeZone);
  });

  it('reads TOSS_INVEST_TIMEZONE from .env', () => {
    writeEnv(dir, { TOSS_INVEST_TIMEZONE: 'Europe/Paris' });

    expect(loadTimeZone(dir)).toBe('Europe/Paris');
  });

  it('falls back to the system zone when unset', () => {
    expect(loadTimeZone(dir)).toBe(systemTimeZone());
  });

  it('rejects a name that is not an IANA zone', () => {
    writeEnv(dir, { TOSS_INVEST_TIMEZONE: 'Mars/Olympus' });

    expect(() => loadTimeZone(dir)).toThrow("TOSS_INVEST_TIMEZONE is not an IANA time zone: 'Mars/Olympus'");
  });
});

describe('loadBrokerageOutputTimeZone', () => {
  afterEach(() => {
    Reflect.deleteProperty(process.env, ENV_KEYS.timeZone);
  });

  it('returns undefined when TOSS_INVEST_TIMEZONE is unset', () => {
    expect(loadBrokerageOutputTimeZone(dir)).toBeUndefined();
  });

  it('returns the IANA zone when set', () => {
    writeEnv(dir, { TOSS_INVEST_TIMEZONE: 'America/New_York' });

    expect(loadBrokerageOutputTimeZone(dir)).toBe('America/New_York');
  });

  it('rejects a name that is not an IANA zone', () => {
    writeEnv(dir, { TOSS_INVEST_TIMEZONE: 'Mars/Olympus' });

    expect(() => loadBrokerageOutputTimeZone(dir)).toThrow(
      "TOSS_INVEST_TIMEZONE is not an IANA time zone: 'Mars/Olympus'",
    );
  });
});

describe('loadReadOnly', () => {
  afterEach(() => {
    Reflect.deleteProperty(process.env, ENV_KEYS.readOnly);
  });

  it('is read-only when TOSS_INVEST_READ_ONLY is unset', () => {
    expect(loadReadOnly(dir)).toBe(true);
  });

  it.each([
    ['0', false],
    ['1', true],
    ['', true],
    ['false', true],
    ['no', true],
    [' 0', true],
  ])('treats %j in .env as read-only=%s', async (value, expected) => {
    await writeFile(join(dir, '.env'), `TOSS_INVEST_READ_ONLY='${value}'\n`);

    expect(loadReadOnly(dir)).toBe(expected);
  });

  it('reads the process environment when .env has no value', () => {
    process.env[ENV_KEYS.readOnly] = '0';

    expect(loadReadOnly(dir)).toBe(false);
  });
});
