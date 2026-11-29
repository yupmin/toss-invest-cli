import { chmod, mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  bookmarkPath,
  createBookmark,
  deleteBookmark,
  listBookmarks,
  readBookmark,
  writeBookmark,
} from '../../src/bookmark/store.js';

let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'toss-bookmark-store-'));
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

const fileOf = (key: string) => join(dir, '.state-dir', `bookmark-${key}.json`);

describe('bookmark store', () => {
  it('creates a private file with an empty item list under .state-dir', async () => {
    createBookmark(dir, 'tech', 'Tech');

    expect(bookmarkPath(dir, 'tech')).toBe(fileOf('tech'));
    expect(await readFile(fileOf('tech'), 'utf8')).toBe('{\n  "name": "Tech",\n  "items": []\n}\n');
    expect((await stat(fileOf('tech'))).mode & 0o777).toBe(0o600);
  });

  it('refuses to overwrite an existing key', () => {
    createBookmark(dir, 'tech', 'Tech');
    writeBookmark(dir, 'tech', { name: 'Tech', items: ['005930'] });

    expect(() => {
      createBookmark(dir, 'tech', 'Other');
    }).toThrow('Bookmark tech already exists');
    expect(readBookmark(dir, 'tech')).toEqual({ name: 'Tech', items: ['005930'] });
  });

  it('writes and reads back the items, keeping the file private', async () => {
    createBookmark(dir, 'tech', 'Tech');
    await chmod(fileOf('tech'), 0o644);

    writeBookmark(dir, 'tech', { name: 'Tech', items: ['005930', 'AAPL'] });

    expect(readBookmark(dir, 'tech')).toEqual({ name: 'Tech', items: ['005930', 'AAPL'] });
    expect((await stat(fileOf('tech'))).mode & 0o777).toBe(0o600);
  });

  it('reports a missing key on read and delete', () => {
    expect(() => readBookmark(dir, 'nope')).toThrow('Bookmark nope does not exist');
    expect(() => {
      deleteBookmark(dir, 'nope');
    }).toThrow('Bookmark nope does not exist');
  });

  it('names the file when its content is not a bookmark', async () => {
    await mkdir(join(dir, '.state-dir'));
    for (const content of [
      'not json',
      '{"name":"x"}',
      '{"name":"x","items":[1]}',
      '{"name":"x","items":["aapl","005930"]}',
      '[]',
    ]) {
      await writeFile(fileOf('bad'), content);
      expect(() => readBookmark(dir, 'bad')).toThrow(`Invalid bookmark file ${fileOf('bad')}`);
    }
  });

  it('lists bookmarks sorted by key and ignores other state files', async () => {
    expect(listBookmarks(dir)).toEqual([]);

    createBookmark(dir, 'zeta', 'Z');
    createBookmark(dir, 'alpha', 'A');
    writeBookmark(dir, 'zeta', { name: 'Z', items: ['1', '2'] });
    await writeFile(join(dir, '.state-dir', 'token.json'), '{}');
    await writeFile(join(dir, '.state-dir', 'bookmark-a.b.json'), '{}');

    expect(listBookmarks(dir)).toEqual([
      { key: 'alpha', name: 'A', 'item-counts': 0 },
      { key: 'zeta', name: 'Z', 'item-counts': 2 },
    ]);

    deleteBookmark(dir, 'alpha');
    expect(listBookmarks(dir).map((row) => row.key)).toEqual(['zeta']);
  });

  it('refuses to write items that are not upper-case letters, digits, . or -', async () => {
    createBookmark(dir, 'tech', 'Tech');
    const before = await readFile(fileOf('tech'), 'utf8');

    for (const item of ['aapl', '삼성전자', 'A B', '', 'A/B']) {
      expect(() => { writeBookmark(dir, 'tech', { name: 'Tech', items: ['005930', item] }); }).toThrow(
        'Invalid bookmark items',
      );
    }
    expect(await readFile(fileOf('tech'), 'utf8')).toBe(before);

    writeBookmark(dir, 'tech', { name: 'Tech', items: ['005930', 'AAPL', 'BRK.B', 'BF-B'] });
    expect(readBookmark(dir, 'tech').items).toEqual(['005930', 'AAPL', 'BRK.B', 'BF-B']);
  });
});
