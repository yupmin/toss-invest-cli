import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CommanderError } from 'commander';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { openBookmarkRepository, withBookmarkRepository } from '../../src/bookmark/repository.js';
import { createBookmarkCommand } from '../../src/commands/bookmark.js';
import { createSqliteFile, type DatabaseConfig } from '../../src/database/config.js';
import { fakeHttp, json } from '../support/fake-http.js';

let dir: string;
let database: DatabaseConfig;
let hasCredentials: boolean;

async function generate(): Promise<void> {
  await withBookmarkRepository(
    () => openBookmarkRepository(database, { create: true }),
    (repository) => repository.generateSchema(),
  );
}

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'toss-bookmark-'));
  await mkdir(join(dir, '.state-dir'));
  database = { kind: 'sqlite', path: join(dir, 'bookmarks.sqlite') };
  stockLookups = [];
  hasCredentials = true;
  await generate();
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

const LISTED = ['005930', 'AAPL', 'TSLA'];
let stockLookups: string[];

const http = fakeHttp((request) => {
  if (request.url.pathname === '/oauth2/token') {
    return json(200, { access_token: 'tok-1', token_type: 'Bearer', expires_in: 86400 });
  }
  const asked = request.url.searchParams.get('symbols') ?? '';
  stockLookups.push(asked);
  const result = asked
    .split(',')
    .flatMap((code) => LISTED.filter((symbol) => symbol === code.toUpperCase()))
    .map((symbol) => ({ symbol, name: `name of ${symbol}` }));
  return json(200, { result });
});

async function run(args: string[], isTTY = false) {
  const log = vi.spyOn(console, 'log').mockClear().mockImplementation(() => undefined);
  const warn = vi.spyOn(console, 'warn').mockClear().mockImplementation(() => undefined);
  const command = createBookmarkCommand({
    isTTY: () => isTTY,
    context: () => {
      if (!hasCredentials) {
        throw new Error('Missing credentials');
      }
      return {
        credentials: { clientId: 'client-1', clientSecret: 's3cr3t' },
        stateDir: join(dir, '.state-dir'),
        now: () => new Date('2026-11-29T00:00:00.000Z'),
        http: http.deps,
      };
    },
    openRepository: () => openBookmarkRepository(database),
  });
  for (const each of [command, ...command.commands]) {
    each.exitOverride().configureOutput({ writeErr: () => undefined });
  }
  await command.parseAsync(args, { from: 'user' });
  return {
    out: log.mock.calls.map((call) => String(call[0])),
    err: warn.mock.calls.map((call) => String(call[0])),
  };
}

async function symbols(): Promise<string[]> {
  const parsed = JSON.parse((await run(['list'])).out.join('\n')) as { symbol: string }[];
  return parsed.map((row) => row.symbol);
}

describe('bookmark list add remove', () => {
  it('starts empty, saves codes, and removes them', async () => {
    expect((await run(['list'])).out).toEqual(['[]']);

    const added = await run(['add', 'aapl,005930,AAPL']);
    expect(added.out).toEqual(['Saved AAPL', 'Saved 005930']);
    expect(await symbols()).toEqual(['AAPL', '005930']);

    const removed = await run(['remove', 'AAPL']);
    expect(removed.out).toEqual(['Removed AAPL']);
    expect(await symbols()).toEqual(['005930']);
  });

  it('warns when a code is unknown or already saved', async () => {
    await run(['add', 'AAPL']);

    const result = await run(['add', 'AAPL,ZZZZ,TSLA']);
    expect(result).toEqual({
      out: ['Saved TSLA'],
      err: ['AAPL is already saved', 'ZZZZ is not a stock code, not saved'],
    });
    expect(stockLookups).toEqual(['AAPL', 'AAPL,ZZZZ,TSLA']);
  });

  it('warns when removing a code that is not saved', async () => {
    const result = await run(['remove', 'NVDA']);
    expect(result).toEqual({ out: [], err: ['NVDA is not saved'] });
  });

  it('rejects an empty symbol list', async () => {
    await expect(run(['add', ' , '])).rejects.toThrow(CommanderError);
  });
});

describe('bookmark without tables', () => {
  const MISSING = 'The database tables do not exist. Run `toss-invest-cli config database generate` first.';

  it('points to config database generate', async () => {
    database = { kind: 'sqlite', path: join(dir, 'empty.sqlite') };
    createSqliteFile(database);

    for (const args of [['list'], ['add', 'AAPL']]) {
      await expect(run(args)).rejects.toThrow(MISSING);
    }
  });

  it('creates neither the SQLite file nor its folder', async () => {
    database = { kind: 'sqlite', path: join(dir, 'nowhere', 'bookmarks.sqlite') };

    await expect(run(['list'])).rejects.toThrow(MISSING);
    expect(existsSync(join(dir, 'nowhere'))).toBe(false);
  });
});