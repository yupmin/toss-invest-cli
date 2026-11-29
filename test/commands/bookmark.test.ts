import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CommanderError } from 'commander';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createBookmarkCommand } from '../../src/commands/bookmark.js';
import { fakeHttp, json } from '../support/fake-http.js';

let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'toss-bookmark-'));
  stockLookups = [];
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

/** Symbols the fake stocks API knows; it leaves out the rest, as the real one does. */
const LISTED = ['005930', '000660', 'AAPL', 'TSLA', 'NVDA'];
let stockLookups: string[];

const http = fakeHttp((request) => {
  if (request.url.pathname === '/oauth2/token') {
    return json(200, { access_token: 'tok-1', token_type: 'Bearer', expires_in: 86400 });
  }
  const asked = request.url.searchParams.get('symbols') ?? '';
  stockLookups.push(asked);
  if (!/^[A-Za-z0-9.,-]+$/.test(asked)) {
    return json(400, { error: { code: 'invalid-request', message: 'invalid symbols' } });
  }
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
    cwd: () => dir,
    isTTY: () => isTTY,
    context: () => ({
      credentials: { clientId: 'client-1', clientSecret: 's3cr3t' },
      stateDir: join(dir, '.state-dir'),
      now: () => new Date('2026-11-29T00:00:00.000Z'),
      http: http.deps,
    }),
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

const file = (key: string) => join(dir, '.state-dir', `bookmark-${key}.json`);
const content = async (key: string): Promise<unknown> => JSON.parse(await readFile(file(key), 'utf8'));

describe('bookmark store and destroy', () => {
  it('creates an empty bookmark and deletes it', async () => {
    const stored = await run(['store', 'tech', '--name', 'Tech stocks']);

    expect(stored.out).toEqual(['Created bookmark tech (Tech stocks)']);
    expect(await content('tech')).toEqual({ name: 'Tech stocks', items: [] });

    const destroyed = await run(['destroy', 'tech', '--yes']);

    expect(destroyed.out).toEqual(['Deleted bookmark tech']);
    await expect(readFile(file('tech'))).rejects.toThrow('ENOENT');
  });

  it('refuses to overwrite an existing key', async () => {
    await run(['store', 'tech', '--name', 'Tech']);
    await run(['attach-item', 'tech', '005930']);

    await expect(run(['store', 'tech', '--name', 'Other'])).rejects.toThrow(
      'Bookmark tech already exists',
    );
    expect(await content('tech')).toEqual({ name: 'Tech', items: ['005930'] });
  });

  it('updates the name and keeps the items', async () => {
    await run(['store', 'tech', '--name', 'Tech']);
    await run(['attach-item', 'tech', '005930,AAPL']);

    const updated = await run(['update', 'tech', '--name', ' Big tech ']);

    expect(updated.out).toEqual(['Updated bookmark tech name to "Big tech"']);
    expect(await content('tech')).toEqual({ name: 'Big tech', items: ['005930', 'AAPL'] });

    await run(['update', 'tech', '--name', '']);
    expect(await content('tech')).toEqual({ name: '', items: ['005930', 'AAPL'] });
  });

  it('replaces the items with --items, alone or with --name', async () => {
    await run(['store', 'tech', '--name', 'Tech']);
    await run(['attach-item', 'tech', '005930,AAPL']);

    const updated = await run(['update', 'tech', '--items', 'TSLA, 000660,TSLA,']);

    expect(updated.out).toEqual(['Updated bookmark tech items to [TSLA, 000660]']);
    expect(await content('tech')).toEqual({ name: 'Tech', items: ['TSLA', '000660'] });

    await run(['update', 'tech', '--name', 'Mixed', '--items', 'NVDA']);
    expect(await content('tech')).toEqual({ name: 'Mixed', items: ['NVDA'] });

    await run(['update', 'tech', '--items', '']);
    expect(await content('tech')).toEqual({ name: 'Mixed', items: [] });
  });

  it('update --items stores lower-case codes in upper case', async () => {
    await run(['store', 'tech', '--name', 'Tech']);

    const updated = await run(['update', 'tech', '--items', 'aapl,AAPL,tsla']);

    expect(stockLookups).toEqual(['AAPL,TSLA']);
    expect(updated.out).toEqual(['Updated bookmark tech items to [AAPL, TSLA]']);
    expect(await content('tech')).toEqual({ name: 'Tech', items: ['AAPL', 'TSLA'] });
  });

  it('update --items fails and changes nothing when a code is not a stock code', async () => {
    await run(['store', 'tech', '--name', 'Tech']);
    await run(['attach-item', 'tech', '005930']);
    stockLookups = [];

    await expect(
      run(['update', 'tech', '--name', 'New', '--items', '삼성전자,005930,ZZZZ']),
    ).rejects.toThrow('Not stock codes: 삼성전자, ZZZZ. Bookmark tech was not changed.');
    expect(stockLookups).toEqual(['005930,ZZZZ']);
    expect(await content('tech')).toEqual({ name: 'Tech', items: ['005930'] });
  });

  it('update requires --name or --items and an existing key', async () => {
    await run(['store', 'tech', '--name', 'Tech']);

    await expect(run(['update', 'tech'])).rejects.toThrow('give --name, --items or both.');
    await expect(run(['update', 'nope', '--name', 'X'])).rejects.toThrow(
      'Bookmark nope does not exist',
    );
    expect(await content('tech')).toEqual({ name: 'Tech', items: [] });
  });

  it('stores an empty name when --name is omitted', async () => {
    const stored = await run(['store', 'tech']);

    expect(stored.out).toEqual(['Created bookmark tech']);
    expect(await content('tech')).toEqual({ name: '', items: [] });
  });

  it('refuses to destroy without --yes and keeps the file', async () => {
    await run(['store', 'tech', '--name', 'Tech']);
    const before = await readFile(file('tech'), 'utf8');

    await expect(run(['destroy', 'tech'])).rejects.toThrow(
      'Deleting bookmark tech cannot be undone. Run again with --yes to delete it.',
    );
    expect(await readFile(file('tech'), 'utf8')).toBe(before);
  });

  it('reports a missing key before asking for --yes', async () => {
    await expect(run(['destroy', 'nope'])).rejects.toThrow('Bookmark nope does not exist');
  });

  it('fails to destroy a missing key', async () => {
    await expect(run(['destroy', 'nope', '--yes'])).rejects.toThrow('Bookmark nope does not exist');
  });
});

describe('bookmark key validation', () => {
  it('rejects keys that are not letters, digits, _ or -', async () => {
    for (const key of ['../x', 'a/b', 'a.b', '', 'with space']) {
      await expect(run(['store', key, '--name', 'X'])).rejects.toThrow(CommanderError);
      await expect(run(['show', key])).rejects.toThrow(CommanderError);
    }
  });

  it('accepts letters, digits, _ and -', async () => {
    await run(['store', 'My_list-2', '--name', 'X']);

    expect(await content('My_list-2')).toEqual({ name: 'X', items: [] });
  });
});

describe('bookmark attach-item and detach-item', () => {
  beforeEach(async () => {
    await run(['store', 'tech', '--name', 'Tech']);
  });

  it('appends codes in order and removes one', async () => {
    const attached = await run(['attach-item', 'tech', '005930']);
    await run(['attach-item', 'tech', 'AAPL']);
    await run(['attach-item', 'tech', '000660']);

    expect(attached.out).toEqual(['Added 005930 to bookmark tech']);
    expect(await content('tech')).toEqual({ name: 'Tech', items: ['005930', 'AAPL', '000660'] });

    const detached = await run(['detach-item', 'tech', 'AAPL']);

    expect(detached.out).toEqual(['Removed AAPL from bookmark tech']);
    expect(await content('tech')).toEqual({ name: 'Tech', items: ['005930', '000660'] });
  });

  it('warns and leaves the file unchanged when the code is already there', async () => {
    await run(['attach-item', 'tech', '005930']);
    const before = await readFile(file('tech'), 'utf8');

    const result = await run(['attach-item', 'tech', '005930']);

    expect(result).toEqual({ out: [], err: ['005930 is already in bookmark tech'] });
    expect(await readFile(file('tech'), 'utf8')).toBe(before);
  });

  it('warns and leaves the file unchanged when the code is not there', async () => {
    await run(['attach-item', 'tech', '005930']);
    const before = await readFile(file('tech'), 'utf8');

    const result = await run(['detach-item', 'tech', 'AAPL']);

    expect(result).toEqual({ out: [], err: ['AAPL is not in bookmark tech'] });
    expect(await readFile(file('tech'), 'utf8')).toBe(before);
  });

  it('trims the code and rejects an empty one', async () => {
    await run(['attach-item', 'tech', ' 005930 ']);

    expect(await content('tech')).toEqual({ name: 'Tech', items: ['005930'] });
    await expect(run(['attach-item', 'tech', ' '])).rejects.toThrow(CommanderError);
  });

  it('attaches comma-separated codes in one call, skipping ones already there', async () => {
    await run(['attach-item', 'tech', 'AAPL']);

    const result = await run(['attach-item', 'tech', '005930, AAPL,000660,005930,']);

    expect(result).toEqual({
      out: ['Added 005930 to bookmark tech', 'Added 000660 to bookmark tech'],
      err: ['AAPL is already in bookmark tech'],
    });
    expect(await content('tech')).toEqual({ name: 'Tech', items: ['AAPL', '005930', '000660'] });
  });

  it('looks all codes up in one request and skips the ones that are not stock codes', async () => {
    const result = await run(['attach-item', 'tech', '005930,삼성전자,ZZZZ,tsla']);

    expect(stockLookups).toEqual(['005930,ZZZZ,TSLA']);
    expect(result).toEqual({
      out: ['Added 005930 to bookmark tech', 'Added TSLA to bookmark tech'],
      err: ['삼성전자 is not a stock code, not added', 'ZZZZ is not a stock code, not added'],
    });
    expect(await content('tech')).toEqual({ name: 'Tech', items: ['005930', 'TSLA'] });
  });

  it('leaves the file unchanged when no code is a stock code', async () => {
    const before = await readFile(file('tech'), 'utf8');

    const result = await run(['attach-item', 'tech', 'ZZZZ']);
    const hangul = await run(['attach-item', 'tech', '삼성전자']);

    expect(result).toEqual({ out: [], err: ['ZZZZ is not a stock code, not added'] });
    expect(hangul).toEqual({ out: [], err: ['삼성전자 is not a stock code, not added'] });
    expect(stockLookups).toEqual(['ZZZZ']);
    expect(await readFile(file('tech'), 'utf8')).toBe(before);
  });

  it('treats a code in another case as the stored symbol', async () => {
    await run(['attach-item', 'tech', 'AAPL']);

    const result = await run(['attach-item', 'tech', 'aapl']);

    expect(result).toEqual({ out: [], err: ['AAPL is already in bookmark tech'] });
  });

  it('attaches the same code in two cases once, without a warning', async () => {
    const result = await run(['attach-item', 'tech', 'aapl,AAPL']);

    expect(result).toEqual({ out: ['Added AAPL to bookmark tech'], err: [] });
    expect(await content('tech')).toEqual({ name: 'Tech', items: ['AAPL'] });
  });

  it('detaches a code given in lower case', async () => {
    await run(['attach-item', 'tech', 'aapl']);

    const result = await run(['detach-item', 'tech', 'aapl']);

    expect(result).toEqual({ out: ['Removed AAPL from bookmark tech'], err: [] });
    expect(await content('tech')).toEqual({ name: 'Tech', items: [] });
  });

  it('detaches comma-separated codes in one call, warning about ones not there', async () => {
    await run(['attach-item', 'tech', '005930,AAPL,000660']);

    const result = await run(['detach-item', 'tech', 'aapl, ZZZZ,005930,AAPL,']);

    expect(result).toEqual({
      out: ['Removed AAPL from bookmark tech', 'Removed 005930 from bookmark tech'],
      err: ['ZZZZ is not in bookmark tech'],
    });
    expect(await content('tech')).toEqual({ name: 'Tech', items: ['000660'] });
  });

  it('rejects a code list with no codes', async () => {
    await expect(run(['attach-item', 'tech', ' , '])).rejects.toThrow(CommanderError);
    await expect(run(['detach-item', 'tech', ' , '])).rejects.toThrow(CommanderError);
  });

  it('fails for a missing key', async () => {
    await expect(run(['attach-item', 'nope', '005930'])).rejects.toThrow(
      'Bookmark nope does not exist',
    );
    expect(stockLookups).toEqual([]);
    await expect(run(['detach-item', 'nope', '005930'])).rejects.toThrow(
      'Bookmark nope does not exist',
    );
  });
});

describe('bookmark show', () => {
  it('prints the name and one code per line', async () => {
    await run(['store', 'tech', '--name', 'Tech']);
    await run(['attach-item', 'tech', '005930']);
    await run(['attach-item', 'tech', 'AAPL']);

    const result = await run(['show', 'tech']);

    expect(result.out.join('\n')).toBe('Name: Tech\n005930\nAAPL');
  });

  it('says when there are no items', async () => {
    await run(['store', 'tech', '--name', 'Tech']);

    expect((await run(['show', 'tech'])).out).toEqual(['Name: Tech', '(no items)']);
  });

  it('fails for a missing key or a malformed file', async () => {
    await expect(run(['show', 'nope'])).rejects.toThrow('Bookmark nope does not exist');

    await mkdir(join(dir, '.state-dir'), { recursive: true });
    await writeFile(file('bad'), '{"name":"Bad","items":"005930"}');

    await expect(run(['show', 'bad'])).rejects.toThrow(`Invalid bookmark file ${file('bad')}`);
  });
});

describe('bookmark list', () => {
  it('prints an empty JSON array when there are no bookmarks', async () => {
    expect((await run(['list'])).out).toEqual(['[]']);
  });

  it('prints key, name and item-counts sorted by key, as JSON without a TTY', async () => {
    await run(['store', 'tech', '--name', 'Tech']);
    await run(['store', 'bank', '--name', 'Banks']);
    await run(['attach-item', 'tech', '005930']);
    await run(['attach-item', 'tech', 'AAPL']);

    const result = await run(['list']);

    expect(JSON.parse(result.out.join('\n'))).toEqual([
      { key: 'bank', name: 'Banks', 'item-counts': 0 },
      { key: 'tech', name: 'Tech', 'item-counts': 2 },
    ]);
  });

  it('prints a table on a TTY', async () => {
    expect((await run(['list'], true)).out).toEqual(['(no rows)']);

    await run(['store', 'tech', '--name', 'Tech']);

    expect((await run(['list'], true)).out).toEqual([
      'key   name  item-counts\n----  ----  -----------\ntech  Tech  0',
    ]);
  });

  it('fails when a bookmark file is malformed', async () => {
    await mkdir(join(dir, '.state-dir'), { recursive: true });
    await writeFile(file('bad'), 'not json');

    await expect(run(['list'])).rejects.toThrow(`Invalid bookmark file ${file('bad')}`);
  });
});
