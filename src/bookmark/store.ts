import { chmodSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ensureStateDir, stateDirPath } from '../config/state-dir.js';

export interface Bookmark {
  name: string;
  items: string[];
}

export interface BookmarkRow {
  key: string;
  name: string;
  'item-counts': number;
}

/** A key becomes part of a file name, so it allows no path separators or dots. */
export const BOOKMARK_KEY = /^[A-Za-z0-9_-]+$/;

/** A stored stock code: upper-case letters, digits, `.` and `-` (e.g. 005930, AAPL, BRK.B). */
export const BOOKMARK_ITEM = /^[A-Z0-9.-]+$/;

const FILE_NAME = /^bookmark-(.+)\.json$/;
const FILE_MODE = 0o600;

export function bookmarkPath(dir: string, key: string): string {
  return join(stateDirPath(dir), `bookmark-${key}.json`);
}

function isBookmark(value: unknown): value is Bookmark {
  if (typeof value !== 'object' || value === null) return false;
  const bookmark = value as Record<string, unknown>;
  return (
    typeof bookmark.name === 'string' &&
    Array.isArray(bookmark.items) &&
    bookmark.items.every((item) => typeof item === 'string' && BOOKMARK_ITEM.test(item))
  );
}

function isMissing(error: unknown): boolean {
  return (error as NodeJS.ErrnoException).code === 'ENOENT';
}

function serialize(bookmark: Bookmark): string {
  return `${JSON.stringify({ name: bookmark.name, items: bookmark.items }, null, 2)}\n`;
}

export function readBookmark(dir: string, key: string): Bookmark {
  const path = bookmarkPath(dir, key);
  let text: string;
  try {
    text = readFileSync(path, 'utf8');
  } catch (error) {
    if (isMissing(error)) throw new Error(`Bookmark ${key} does not exist`, { cause: error });
    throw error;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    parsed = undefined;
  }
  if (!isBookmark(parsed)) {
    throw new Error(
      `Invalid bookmark file ${path}: expected {"name": string, "items": string[]} ` +
        'with items of upper-case letters, digits, . and -',
    );
  }
  return parsed;
}

/** All bookmarks in `<dir>/.state-dir`, sorted by key. */
export function listBookmarks(dir: string): BookmarkRow[] {
  let names: string[];
  try {
    names = readdirSync(stateDirPath(dir));
  } catch (error) {
    if (isMissing(error)) return [];
    throw error;
  }
  return names
    .flatMap((name) => FILE_NAME.exec(name)?.[1] ?? [])
    .filter((key) => BOOKMARK_KEY.test(key))
    .sort()
    .map((key) => {
      const { name, items } = readBookmark(dir, key);
      return { key, name, 'item-counts': items.length };
    });
}

/** Creates an empty bookmark. Fails when the key already exists. */
export function createBookmark(dir: string, key: string, name: string): void {
  ensureStateDir(dir);
  const path = bookmarkPath(dir, key);
  try {
    writeFileSync(path, serialize({ name, items: [] }), { mode: FILE_MODE, flag: 'wx' });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') {
      throw new Error(`Bookmark ${key} already exists`, { cause: error });
    }
    throw error;
  }
}

export function writeBookmark(dir: string, key: string, bookmark: Bookmark): void {
  const invalid = bookmark.items.filter((item) => !BOOKMARK_ITEM.test(item));
  if (invalid.length > 0) {
    throw new Error(
      `Invalid bookmark items ${invalid.join(', ')}: use upper-case letters, digits, . and -`,
    );
  }
  const path = bookmarkPath(dir, key);
  writeFileSync(path, serialize(bookmark), { mode: FILE_MODE });
  // writeFile's mode applies only on create; tighten a pre-existing file too.
  chmodSync(path, FILE_MODE);
}

export function deleteBookmark(dir: string, key: string): void {
  try {
    rmSync(bookmarkPath(dir, key));
  } catch (error) {
    if (isMissing(error)) throw new Error(`Bookmark ${key} does not exist`, { cause: error });
    throw error;
  }
}
