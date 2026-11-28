import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseEnv } from 'node:util';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { maskSecret, writeCredentials } from '../../src/config/env.js';

const creds = { clientId: 'my-id', clientSecret: 'my-secret-1234' };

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

describe('writeCredentials', () => {
  it('creates a single-quoted .env readable only by the owner', async () => {
    writeCredentials(dir, creds);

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

    writeCredentials(dir, creds);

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
    writeCredentials(dir, creds);
    const first = await readEnv();

    writeCredentials(dir, creds);

    expect(await readEnv()).toBe(first);
  });

  it.each(['', "it's", 'a\nb', 'a\rb'])(
    'rejects %j and leaves no file behind',
    async (bad) => {
      expect(() =>
        writeCredentials(dir, { clientId: 'id', clientSecret: bad }),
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
