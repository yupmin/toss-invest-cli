import { createSqliteFile, type DatabaseConfig } from '../database/config.js';
import { KEY_MAX_LENGTH, TABLES_MISSING, type Currency, type TableReport } from '../database/schema.js';

export type { Currency } from '../database/schema.js';

/** Letters, digits, `_` and `-`, at most `KEY_MAX_LENGTH` characters. */
export const BOOKMARK_KEY = new RegExp(`^[A-Za-z0-9_-]{1,${String(KEY_MAX_LENGTH)}}$`);

/** A stored stock code: upper-case letters, digits, `.` and `-` (e.g. 005930, AAPL, BRK.B). */
export const BOOKMARK_ITEM = /^[A-Z0-9.-]+$/;

/** Item fields a command sets. A field left out keeps its value, or takes the column default (0, 0, USD) on insert. */
export interface ItemFields {
  quantity?: number;
  currency?: Currency;
  averageCost?: number;
}

export interface BookmarkItem {
  symbol: string;
  quantity: number;
  currency: Currency;
  averageCost: number;
  createdAt: string;
  updatedAt: string;
}

export interface Bookmark {
  key: string;
  name: string;
  deposit: number;
  currency: Currency;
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

/** Bookmark fields a command sets. A field left out keeps its value. */
export interface BookmarkFields {
  name?: string;
  deposit?: number;
  currency?: Currency;
}

export interface BookmarkChanges extends BookmarkFields {
  /** The new set of symbols. Symbols that stay keep their fields. */
  items?: string[];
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

/** The column each bookmark field is stored in. */
const BOOKMARK_FIELD_COLUMNS = {
  name: 'name',
  deposit: 'deposit',
  currency: 'currency',
} as const satisfies Record<keyof Required<BookmarkFields>, string>;

type FieldColumn = [string, number | string];

/** `[column, value]` for each field of `fields` that is set, in the order of `columns`. */
function fieldColumns<F extends object>(columns: Record<keyof F, string>, fields: F): FieldColumn[] {
  return (Object.keys(columns) as (keyof F)[]).flatMap((field) => {
    const value = fields[field] as number | string | undefined;
    return value === undefined ? [] : [[columns[field], value]];
  });
}

export const bookmarkFieldColumns = (fields: BookmarkFields) => fieldColumns(BOOKMARK_FIELD_COLUMNS, fields);
export const itemFieldColumns = (fields: ItemFields) => fieldColumns(ITEM_FIELD_COLUMNS, fields);

/** The `SET` list of an UPDATE that sets `columns` and `updated_at`, with its parameters. */
export function setClause(
  columns: readonly FieldColumn[],
  at: unknown,
  q: (identifier: string) => string,
): { sql: string; params: unknown[] } {
  return {
    sql: [...columns.map(([column]) => column), 'updated_at'].map((column) => `${q(column)} = ?`).join(', '),
    params: [...columns.map(([, value]) => value), at],
  };
}

/**
 * The columns and one row of values per symbol of an item INSERT. Fields left
 * out are not listed, so the database fills in their defaults.
 */
export function itemInsertRows(
  id: number,
  symbols: readonly string[],
  fields: ItemFields,
  at: unknown,
): { columns: string[]; rows: unknown[][] } {
  const set = itemFieldColumns(fields);
  return {
    columns: ['bookmark_id', 'symbol', ...set.map(([column]) => column), 'created_at', 'updated_at'],
    rows: symbols.map((symbol) => [id, symbol, ...set.map(([, value]) => value), at, at]),
  };
}

/** The symbols `next` adds to `current` and the ones it drops, each in its list's order. */
export function diffSymbols(
  current: readonly string[],
  next: readonly string[],
): { added: string[]; removed: string[] } {
  return {
    added: next.filter((symbol) => !current.includes(symbol)),
    removed: current.filter((symbol) => !next.includes(symbol)),
  };
}

/** An item from a `bookmark_items` row; `toIso` reads the driver's timestamp value. */
function toItem(row: Record<string, unknown>, toIso: (value: unknown) => string): BookmarkItem {
  return {
    symbol: row.symbol as string,
    quantity: row.quantity as number,
    currency: row.currency as Currency,
    averageCost: row.average_cost as number,
    createdAt: toIso(row.created_at),
    updatedAt: toIso(row.updated_at),
  };
}

/** A bookmark from its `bookmarks` row and its `bookmark_items` rows. */
export function toBookmark(
  key: string,
  row: Record<string, unknown>,
  items: readonly Record<string, unknown>[],
  toIso: (value: unknown) => string,
): Bookmark {
  return {
    key,
    name: row.name as string,
    deposit: row.deposit as number,
    currency: row.currency as Currency,
    createdAt: toIso(row.created_at),
    updatedAt: toIso(row.updated_at),
    items: items.map((item) => toItem(item, toIso)),
  };
}

/** A `list` row; the drivers return the count as a number or a string. */
export function toSummary(row: Record<string, unknown>): BookmarkSummary {
  return { key: row.key as string, name: row.name as string, itemCount: Number(row.item_count) };
}

/** Every method of `repository`, with the driver's missing-table error turned into `TABLES_MISSING`. */
function translateMissingTable(
  repository: BookmarkRepository,
  isMissingTable: (error: unknown) => boolean,
): BookmarkRepository {
  const methods = Object.entries(repository) as [string, (...args: never[]) => Promise<unknown>][];
  return Object.fromEntries(
    methods.map(([name, method]) => [
      name,
      async (...args: never[]) => {
        try {
          return await method(...args);
        } catch (error) {
          throw isMissingTable(error) ? new Error(TABLES_MISSING, { cause: error }) : error;
        }
      },
    ]),
  ) as unknown as BookmarkRepository;
}

/** With `create`, a missing SQLite file is created; otherwise only an existing one is opened. */
export async function openBookmarkRepository(
  config: DatabaseConfig,
  { create = false }: { create?: boolean } = {},
): Promise<BookmarkRepository> {
  // Imported on demand so that commands without bookmarks load no driver.
  if (config.kind === 'sqlite') {
    if (create) {
      createSqliteFile(config);
    }
    const { openSqliteRepository, isMissingTable } = await import('./sqlite-repository.js');
    return translateMissingTable(openSqliteRepository(config), isMissingTable);
  }
  const { openMysqlRepository, isMissingTable } = await import('./mysql-repository.js');
  return translateMissingTable(await openMysqlRepository(config), isMissingTable);
}

/** Opens the repository with `open`, runs `work`, and always closes it. */
export async function withBookmarkRepository<T>(
  open: () => Promise<BookmarkRepository>,
  work: (repository: BookmarkRepository) => Promise<T>,
): Promise<T> {
  const repository = await open();
  try {
    return await work(repository);
  } finally {
    await repository.close();
  }
}
