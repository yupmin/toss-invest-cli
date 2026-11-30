import type { DatabaseConfig } from '../database/config.js';
import { KEY_MAX_LENGTH, type Currency, type TableReport } from '../database/schema.js';

export type { Currency } from '../database/schema.js';

/** Letters, digits, `_` and `-`, at most `KEY_MAX_LENGTH` characters. */
export const BOOKMARK_KEY = new RegExp(`^[A-Za-z0-9_-]{1,${String(KEY_MAX_LENGTH)}}$`);

/** A stored stock code: upper-case letters, digits, `.` and `-` (e.g. 005930, AAPL, BRK.B). */
export const BOOKMARK_ITEM = /^[A-Z0-9.-]+$/;

/** Item fields a command sets. A field left out keeps its value (or stays empty). */
export interface ItemFields {
  quantity?: number;
  currency?: Currency;
  averageCost?: number;
}

export interface BookmarkItem {
  symbol: string;
  quantity: number | null;
  currency: Currency | null;
  averageCost: number | null;
  createdAt: string;
  updatedAt: string;
}

export interface Bookmark {
  key: string;
  name: string;
  createdAt: string;
  updatedAt: string;
  /** In the order they were added. */
  items: BookmarkItem[];
}

export interface BookmarkSummary {
  key: string;
  name: string;
  itemCount: number;
}

export interface BookmarkChanges {
  name?: string;
  /** The new set of symbols. Symbols that stay keep their fields. */
  symbols?: string[];
}

/**
 * Bookmark storage. Every write that touches more than one row is one
 * transaction. Writes to a missing key fail with `Bookmark <key> does not exist`.
 */
export interface BookmarkRepository {
  /** Creates the missing tables and reports column mismatches in existing ones. */
  generateSchema: () => Promise<TableReport[]>;
  /** All bookmarks, sorted by key. */
  list: () => Promise<BookmarkSummary[]>;
  find: (key: string) => Promise<Bookmark | undefined>;
  /** Fails with `Bookmark <key> already exists` when the key is taken. */
  create: (key: string, name: string, symbols: readonly string[]) => Promise<void>;
  update: (key: string, changes: BookmarkChanges) => Promise<void>;
  destroy: (key: string) => Promise<void>;
  /** Adds symbols that are not in the bookmark yet. */
  attachItems: (key: string, symbols: readonly string[], fields: ItemFields) => Promise<void>;
  /** Sets the given fields on symbols already in the bookmark. */
  updateItems: (key: string, symbols: readonly string[], fields: ItemFields) => Promise<void>;
  detachItems: (key: string, symbols: readonly string[]) => Promise<void>;
  close: () => Promise<void>;
}

export function bookmarkMissing(key: string): Error {
  return new Error(`Bookmark ${key} does not exist`);
}

export function bookmarkExists(key: string): Error {
  return new Error(`Bookmark ${key} already exists`);
}

/** The column each item field is stored in. */
const ITEM_FIELD_COLUMNS = {
  quantity: 'quantity',
  currency: 'currency',
  averageCost: 'average_cost',
} as const satisfies Record<keyof Required<ItemFields>, string>;

/** `[column, value]` for each field that is set. */
export function itemFieldColumns(fields: ItemFields): [string, number | string][] {
  return (Object.keys(ITEM_FIELD_COLUMNS) as (keyof ItemFields)[]).flatMap((field) => {
    const value = fields[field];
    return value === undefined ? [] : [[ITEM_FIELD_COLUMNS[field], value]];
  });
}

export async function openBookmarkRepository(config: DatabaseConfig): Promise<BookmarkRepository> {
  // Imported on demand so that commands without bookmarks load no driver.
  if (config.kind === 'sqlite') {
    const { openSqliteRepository } = await import('./sqlite-repository.js');
    return openSqliteRepository(config);
  }
  const { openMysqlRepository } = await import('./mysql-repository.js');
  return openMysqlRepository(config);
}
