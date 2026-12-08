import { createSqliteFile, type DatabaseConfig } from '../database/config.js';
import { TABLES_MISSING, type TableReport } from '../database/schema.js';

/** A stored stock code: upper-case letters, digits, `.` and `-`. */
export const BOOKMARK_SYMBOL = /^[A-Z0-9.-]+$/;

export interface SavedSymbol {
  symbol: string;
  createdAt: string;
  updatedAt: string;
}

export interface BookmarkSymbolRepository {
  generateSchema: () => Promise<TableReport[]>;
  list: () => Promise<SavedSymbol[]>;
  /** Adds symbols not already saved; ignores duplicates in `symbols`. */
  add: (symbols: readonly string[]) => Promise<string[]>;
  remove: (symbols: readonly string[]) => Promise<string[]>;
  close: () => Promise<void>;
}

function isMissingTable(error: unknown): boolean {
  return (error as { code?: unknown } | undefined)?.code === 'P2021';
}

function translateMissingTable(repository: BookmarkSymbolRepository): BookmarkSymbolRepository {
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
  ) as unknown as BookmarkSymbolRepository;
}

export async function openBookmarkRepository(
  config: DatabaseConfig,
  { create = false }: { create?: boolean } = {},
): Promise<BookmarkSymbolRepository> {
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
  open: () => Promise<BookmarkSymbolRepository>,
  work: (repository: BookmarkSymbolRepository) => Promise<T>,
): Promise<T> {
  const repository = await open();
  try {
    return await work(repository);
  } finally {
    await repository.close();
  }
}