import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { Command } from 'commander';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  checkDatabase as realCheckDatabase,
  createConfigCommand,
  type ConfigDeps,
  type Validate,
} from '../../src/commands/config.js';
import type { DatabaseConfig } from '../../src/database/config.js';
import { ENV_KEYS } from '../../src/config/env.js';

let dir: string;

function clearEnv(): void {
  for (const key of Object.values(ENV_KEYS)) {
    Reflect.deleteProperty(process.env, key);
  }
}

let checkDatabase: ConfigDeps['checkDatabase'];

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'toss-config-'));
  clearEnv();
  checkDatabase = realCheckDatabase;
});

function allCommands(command: Command): Command[] {
  return [command, ...command.commands.flatMap(allCommands)];
}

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
      if (result === true) {
        return Promise.resolve(answer);
      }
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
    checkDatabase: (config) => checkDatabase(config),
  });
  for (const each of allCommands(command)) {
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

  it('writes .env from flags without prompting', async () => {
    const result = await run(
      ['init', '--client-id', 'flag-id', '--client-secret', 'flag-secret-1234', '--timezone', 'UTC'],
    );

    expect(result.asked).toEqual([]);
    expect(await readFile(join(dir, '.env'), 'utf8')).toBe(
      "TOSS_INVEST_CLIENT_ID='flag-id'\nTOSS_INVEST_CLIENT_SECRET='flag-secret-1234'\nTOSS_INVEST_TIMEZONE='UTC'\n",
    );
    expect(result.out.join('\n')).not.toContain('flag-secret');
  });

  it('prompts only for values omitted on the command line', async () => {
    const result = await run(
      ['init', '--client-id', 'flag-id'],
      ['flag-secret-1234'],
    );

    expect(result.asked).toEqual(['Client Secret:', 'Time zone (system: Asia/Seoul):']);
  });

  it('rejects an invalid --timezone before writing .env', async () => {
    await expect(
      run(['init', '--client-id', 'id', '--client-secret', 'secret', '--timezone', 'Mars/Olympus']),
    ).rejects.toThrow('timezone must be an IANA time zone');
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
      'TOSS_INVEST_API_BASE_URL: (not set), using https://openapi.tossinvest.com',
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
      'TOSS_INVEST_API_BASE_URL: (not set), using https://openapi.tossinvest.com',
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
      'TOSS_INVEST_API_BASE_URL: (not set), using https://openapi.tossinvest.com',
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
      'TOSS_INVEST_API_BASE_URL: (not set), using https://openapi.tossinvest.com',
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

const envFile = () => readFile(join(dir, '.env'), 'utf8');

describe('config database', () => {
  it('defaults to SQLite: creates the file and saves the driver and path', async () => {
    const result = await run(['database']);

    const file = join(dir, '.state-dir', 'toss-invest.sqlite');
    expect((await stat(file)).isFile()).toBe(true);
    expect(result.out).toEqual([
      `Opened SQLite ${file}`,
      `Saved TOSS_INVEST_DATABASE=sqlite and TOSS_INVEST_SQLITE_PATH=.state-dir/toss-invest.sqlite to ${join(dir, '.env')}`,
      'Run `toss-invest-cli config database generate` to create the database tables.',
    ]);
    expect(await envFile()).toBe(
      "TOSS_INVEST_DATABASE='sqlite'\nTOSS_INVEST_SQLITE_PATH='.state-dir/toss-invest.sqlite'\n",
    );
  });

  it('takes a SQLite path relative to the working directory', async () => {
    await run(['database', 'sqlite', '--path', 'data/bookmarks.db']);

    expect((await stat(join(dir, 'data', 'bookmarks.db'))).isFile()).toBe(true);
    expect(await envFile()).toContain("TOSS_INVEST_SQLITE_PATH='data/bookmarks.db'");
  });

  it('prompts for MySQL, tests the connection and saves the settings', async () => {
    const tried: DatabaseConfig[] = [];
    checkDatabase = (config) => {
      tried.push(config);
      return Promise.resolve();
    };

    const result = await run(['database', 'mysql'], ['db.local:3307', 'me', "p@ss'", 'p@ss', 'stocks']);

    expect(result.asked).toEqual([
      'MySQL host (host or host:port):',
      'MySQL username:',
      'MySQL password (empty for none):',
      'MySQL database:',
    ]);
    expect(tried).toEqual([
      { kind: 'mysql', host: 'db.local', port: 3307, user: 'me', password: 'p@ss', database: 'stocks' },
    ]);
    expect(result.out).toEqual([
      'Connected to MySQL me@db.local:3307/stocks',
      `Saved TOSS_INVEST_DATABASE=mysql and the MySQL settings to ${join(dir, '.env')}`,
      'Run `toss-invest-cli config database generate` to create the database tables.',
    ]);
    expect(await envFile()).toBe(
      "TOSS_INVEST_DATABASE='mysql'\nTOSS_INVEST_MYSQL_HOST='db.local:3307'\n" +
        "TOSS_INVEST_MYSQL_USERNAME='me'\nTOSS_INVEST_MYSQL_PASSWORD='p@ss'\n" +
        "TOSS_INVEST_MYSQL_DATABASE='stocks'\n",
    );
  });

  it('re-asks for an invalid host and accepts an empty password', async () => {
    const tried: DatabaseConfig[] = [];
    checkDatabase = (config) => {
      tried.push(config);
      return Promise.resolve();
    };

    const result = await run(['database', 'mysql'], ['my host', 'db:70000', 'localhost', 'root', '', 'stocks']);

    expect(result.rejections).toHaveLength(2);
    expect(tried).toEqual([
      { kind: 'mysql', host: 'localhost', user: 'root', password: '', database: 'stocks' },
    ]);
    expect(await envFile()).not.toContain('TOSS_INVEST_MYSQL_PASSWORD');
  });

  it('saves nothing when the MySQL connection fails', async () => {
    checkDatabase = () => Promise.reject(new Error("Access denied for user 'me'."));

    await expect(run(['database', 'mysql'], ['db.local', 'me', 'pw', 'stocks'])).rejects.toThrow(
      "Cannot connect to MySQL me@db.local/stocks: Access denied for user 'me'. Nothing was saved.",
    );
    await expect(envFile()).rejects.toThrow('ENOENT');
  });

  it('names the error code when the driver gives no message', async () => {
    checkDatabase = () => Promise.reject(Object.assign(new AggregateError([], ''), { code: 'ECONNREFUSED' }));

    await expect(run(['database', 'mysql'], ['db.local', 'me', 'pw', 'stocks'])).rejects.toThrow(
      'Cannot connect to MySQL me@db.local/stocks: ECONNREFUSED. Nothing was saved.',
    );
  });

  it('rejects an unknown driver and --path with mysql', async () => {
    await expect(run(['database', 'postgres'])).rejects.toThrow('Allowed choices are sqlite, mysql');
    await expect(run(['database', 'mysql', '--path', 'x.db'])).rejects.toThrow(
      '--path applies only to sqlite.',
    );
  });
});

describe('config database generate', () => {
  const sqliteFile = () => join(dir, '.state-dir', 'toss-invest.sqlite');

  it('creates the tables, then finds them on a second run', async () => {
    const first = await run(['database', 'generate']);

    expect(first.out).toEqual([
      `Database: SQLite ${sqliteFile()}`,
      'Created table brokerages',
      'Created table brokerage_items',
      'Created table bookmark_groups',
      'Created table bookmark_group_items',
    ]);

    const second = await run(['database', 'generate']);

    expect(second.out).toEqual([
      `Database: SQLite ${sqliteFile()}`,
      'Table brokerages already exists and matches',
      'Table brokerage_items already exists and matches',
      'Table bookmark_groups already exists and matches',
      'Table bookmark_group_items already exists and matches',
    ]);
    expect(second.err).toEqual([]);
  });

  it('uses the SQLite path saved in .env', async () => {
    await writeFile(join(dir, '.env'), "TOSS_INVEST_SQLITE_PATH='other.sqlite'\n");

    const result = await run(['database', 'generate']);

    expect(result.out[0]).toBe(`Database: SQLite ${join(dir, 'other.sqlite')}`);
  });

  it('reports every column of an existing table that differs, and fails', async () => {
    await mkdir(join(dir, '.state-dir'));
    const db = new DatabaseSync(sqliteFile());
    db.exec('CREATE TABLE brokerages (id INTEGER PRIMARY KEY, "key" TEXT, name INTEGER NOT NULL, extra TEXT)');
    db.close();

    const result = run(['database', 'generate']);

    await expect(result).rejects.toThrow(
      '7 column mismatch(es). Fix those columns or drop the tables, then run generate again.',
    );
    const warn = vi.mocked(console.warn).mock.calls.map((call) => String(call[0]));
    const log = vi.mocked(console.log).mock.calls.map((call) => String(call[0]));
    expect(log).toEqual([
      `Database: SQLite ${sqliteFile()}`,
      'Table brokerages already exists but differs:',
      'Created table brokerage_items',
      'Created table bookmark_groups',
      'Created table bookmark_group_items',
    ]);
    expect(warn).toEqual([
      '  brokerages.key: NULL, expected TEXT NOT NULL',
      '  brokerages.name: type INTEGER, expected TEXT NOT NULL',
      '  brokerages.deposit: missing, expected REAL NOT NULL DEFAULT 0',
      "  brokerages.currency: missing, expected TEXT NOT NULL DEFAULT 'USD'",
      '  brokerages.created_at: missing, expected TEXT NOT NULL',
      '  brokerages.updated_at: missing, expected TEXT NOT NULL',
      '  brokerages.extra: unexpected column',
    ]);
  });

  it('reports item fields that allow NULL or lack their default', async () => {
    await run(['database', 'generate']);
    const db = new DatabaseSync(sqliteFile());
    db.exec(`DROP TABLE brokerage_items;
      CREATE TABLE brokerage_items (
        id INTEGER PRIMARY KEY, brokerage_id INTEGER NOT NULL, symbol TEXT NOT NULL,
        quantity REAL, currency TEXT NOT NULL DEFAULT 'KRW', average_cost REAL NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL)`);
    db.close();
    vi.mocked(console.warn).mockClear();

    await expect(run(['database', 'generate'])).rejects.toThrow('3 column mismatch(es).');
    expect(vi.mocked(console.warn).mock.calls.map((call) => String(call[0]))).toEqual([
      '  brokerage_items.quantity: NULL, expected REAL NOT NULL DEFAULT 0',
      '  brokerage_items.quantity: default none, expected REAL NOT NULL DEFAULT 0',
      "  brokerage_items.currency: default KRW, expected TEXT NOT NULL DEFAULT 'USD'",
    ]);
  });

  it('fails on an unknown driver or incomplete MySQL settings', async () => {
    await writeFile(join(dir, '.env'), "TOSS_INVEST_DATABASE='postgres'\n");
    await expect(run(['database', 'generate'])).rejects.toThrow(
      "TOSS_INVEST_DATABASE must be sqlite or mysql, not 'postgres'.",
    );

    clearEnv();
    await writeFile(join(dir, '.env'), "TOSS_INVEST_DATABASE='mysql'\nTOSS_INVEST_MYSQL_HOST='db'\n");
    await expect(run(['database', 'generate'])).rejects.toThrow(
      'Missing MySQL settings (TOSS_INVEST_MYSQL_USERNAME, TOSS_INVEST_MYSQL_DATABASE).',
    );
  });
});
