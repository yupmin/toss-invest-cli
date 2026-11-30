import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ENV_KEYS } from '../../src/config/env.js';
import { loadDatabaseConfig, parseHost } from '../../src/database/config.js';

let dir: string;

function clearEnv(): void {
  for (const key of Object.values(ENV_KEYS)) {
    Reflect.deleteProperty(process.env, key);
  }
}

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'toss-database-'));
  clearEnv();
});

afterEach(async () => {
  clearEnv();
  await rm(dir, { recursive: true, force: true });
});

describe('parseHost', () => {
  it('reads a host with an optional port', () => {
    expect(parseHost('localhost')).toEqual({ host: 'localhost' });
    expect(parseHost(' db.example.com:3306 ')).toEqual({ host: 'db.example.com', port: 3306 });
  });

  it('explains a host it cannot use', () => {
    for (const value of ['', 'two words', 'db:', 'db:0', 'db:65536', 'db:x']) {
      expect(typeof parseHost(value)).toBe('string');
    }
  });
});

describe('loadDatabaseConfig', () => {
  it('defaults to SQLite in .state-dir', () => {
    expect(loadDatabaseConfig(dir)).toEqual({
      kind: 'sqlite',
      path: join(dir, '.state-dir', 'toss-invest.sqlite'),
    });
  });

  it('reads MySQL settings from .env, with no password when unset', async () => {
    await writeFile(
      join(dir, '.env'),
      "TOSS_INVEST_DATABASE='mysql'\nTOSS_INVEST_MYSQL_HOST='db:3307'\n" +
        "TOSS_INVEST_MYSQL_USERNAME='me'\nTOSS_INVEST_MYSQL_DATABASE='stocks'\n",
    );

    expect(loadDatabaseConfig(dir)).toEqual({
      kind: 'mysql',
      host: 'db',
      port: 3307,
      user: 'me',
      password: '',
      database: 'stocks',
    });
  });

  it('rejects an invalid MySQL host', async () => {
    await writeFile(
      join(dir, '.env'),
      "TOSS_INVEST_DATABASE='mysql'\nTOSS_INVEST_MYSQL_HOST='db:99999'\n" +
        "TOSS_INVEST_MYSQL_USERNAME='me'\nTOSS_INVEST_MYSQL_DATABASE='stocks'\n",
    );

    expect(() => loadDatabaseConfig(dir)).toThrow('TOSS_INVEST_MYSQL_HOST is invalid');
  });
});
