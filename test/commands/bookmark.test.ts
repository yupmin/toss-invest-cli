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

interface Shown {
  key: string;
  name: string;
  'created-at': string;
  'updated-at': string;
  items: { symbol: string }[];
}

async function show(key: string): Promise<Shown> {
  return JSON.parse((await run(['show', key])).out.join('\n')) as Shown;
}

describe('bookmark store and destroy', () => {
  it('creates an empty group and deletes it with --yes', async () => {
    expect((await run(['store', 'watch', '--name', 'Watchlist'])).out).toEqual([
      'Created bookmark watch (Watchlist)',
    ]);
    expect((await show('watch')).name).toBe('Watchlist');
    expect((await show('watch')).items).toEqual([]);

    await expect(run(['destroy', 'watch'])).rejects.toThrow('cannot be undone');
    expect((await run(['destroy', 'watch', '--yes'])).out).toEqual(['Deleted bookmark watch']);
    await expect(run(['show', 'watch'])).rejects.toThrow('does not exist');
  });
});

describe('bookmark attach-item and detach-item', () => {
  beforeEach(async () => {
    await run(['store', 'watch', '--name', 'Watch']);
  });

  it('adds and removes symbols', async () => {
    await run(['attach-item', 'watch', 'aapl,005930,AAPL']);
    expect((await show('watch')).items.map((item) => item.symbol)).toEqual(['AAPL', '005930']);

    const removed = await run(['detach-item', 'watch', 'AAPL']);
    expect(removed.out).toEqual(['Removed AAPL from bookmark watch']);
    expect((await show('watch')).items.map((item) => item.symbol)).toEqual(['005930']);
  });

  it('warns when a code is unknown or already in the group', async () => {
    await run(['attach-item', 'watch', 'AAPL']);

    const result = await run(['attach-item', 'watch', 'AAPL,ZZZZ,TSLA']);
    expect(result).toEqual({
      out: ['Added TSLA to bookmark watch'],
      err: ['AAPL is already in bookmark watch', 'ZZZZ is not a stock code, not added'],
    });
    expect(stockLookups).toEqual(['AAPL', 'AAPL,ZZZZ,TSLA']);
  });

  it('accepts unknown codes with --force and no credentials', async () => {
    hasCredentials = false;
    const result = await run(['attach-item', 'watch', 'ZZZZ', '--force']);
    expect(result).toEqual({
      out: ['Added ZZZZ to bookmark watch'],
      err: [],
    });
    expect(stockLookups).toEqual([]);
    expect((await show('watch')).items.map((item) => item.symbol)).toEqual(['ZZZZ']);
  });

  it('rejects an empty symbol list', async () => {
    await expect(run(['attach-item', 'watch', ' , '])).rejects.toThrow(CommanderError);
  });
});

describe('bookmark update', () => {
  it('changes only the display name', async () => {
    await run(['store', 'irp', '--name', 'IRP']);
    await run(['update', 'irp', '--name', 'IRP picks']);
    expect((await show('irp')).name).toBe('IRP picks');
  });
});

describe('bookmark without tables', () => {
  const MISSING = 'The database tables do not exist. Run `toss-invest-cli config database generate` first.';

  it('points to config database generate', async () => {
    database = { kind: 'sqlite', path: join(dir, 'empty.sqlite') };
    createSqliteFile(database);

    for (const args of [['list'], ['store', 'x']]) {
      await expect(run(args)).rejects.toThrow(MISSING);
    }
  });

  it('creates neither the SQLite file nor its folder', async () => {
    database = { kind: 'sqlite', path: join(dir, 'nowhere', 'bookmarks.sqlite') };

    await expect(run(['list'])).rejects.toThrow(MISSING);
    expect(existsSync(join(dir, 'nowhere'))).toBe(false);
  });
});