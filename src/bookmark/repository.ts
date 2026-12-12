import { createSqliteFile, type DatabaseConfig } from '../database/config.js';
import { KEY_MAX_LENGTH, TABLES_MISSING, type TableReport } from '../database/schema.js';
import { diffSymbols } from '../brokerage/repository.js';

export type { Currency } from '../database/schema.js';

/** Letters, digits, `_` and `-`, at most `KEY_MAX_LENGTH` characters. */
export const BOOKMARK_KEY = new RegExp(`^[A-Za-z0-9_-]{1,${String(KEY_MAX_LENGTH)}}$`);

/** A stored stock code: upper-case letters, digits, `.` and `-`. */
export const BOOKMARK_ITEM = /^[A-Z0-9.-]+$/;

export interface BookmarkSymbolRow {
  symbol: string;
  createdAt: string;
  updatedAt: string;
}

export interface LocalBookmark {
  key: string;
  name: string;
  createdAt: string;
  updatedAt: string;
  /** In the order they were added. */
  items: BookmarkSymbolRow[];
}

export interface BookmarkSummary {
  key: string;
  name: string;
  itemCount: number;
}

export interface BookmarkFields {
  name?: string;
}

/**
 * Named bookmark groups (`bookmark_groups` / `bookmark_group_items`).
 * Legacy main `bookmarks` / `bookmark_items` are portfolio tables and migrate to brokerages only.
 */
export interface BookmarkRepository {
  generateSchema: () => Promise<TableReport[]>;
  list: () => Promise<BookmarkSummary[]>;
  find: (key: string) => Promise<LocalBookmark | undefined>;
  create: (key: string, name: string, symbols: readonly string[]) => Promise<void>;
  update: (key: string, changes: BookmarkFields) => Promise<void>;
  destroy: (key: string) => Promise<void>;
  attachItems: (key: string, symbols: readonly string[]) => Promise<void>;
  detachItems: (key: string, symbols: readonly string[]) => Promise<void>;
  close: () => Promise<void>;
}

export function bookmarkMissing(key: string): Error {
  return new Error(`Bookmark ${key} does not exist`);
}

export function bookmarkExists(key: string): Error {
  return new Error(`Bookmark ${key} already exists`);
}

export { diffSymbols };

function isMissingTable(error: unknown): boolean {
  return (error as { code?: unknown } | undefined)?.code === 'P2021';
}

function translateMissingTable(repository: BookmarkRepository): BookmarkRepository {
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

export async function openBookmarkRepository(
  config: DatabaseConfig,
  { create = false }: { create?: boolean } = {},
): Promise<BookmarkRepository> {
  if (config.kind === 'sqlite') {
    if (create) {
      createSqliteFile(config);
    }
    const { openSqliteBookmarkRepository } = await import('./sqlite-repository.js');
    return translateMissingTable(openSqliteBookmarkRepository(config));
  }
  const { openMysqlBookmarkRepository } = await import('./mysql-repository.js');
  return translateMissingTable(await openMysqlBookmarkRepository(config));
}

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