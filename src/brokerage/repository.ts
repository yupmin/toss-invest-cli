import { createSqliteFile, type DatabaseConfig } from '../database/config.js';
import { KEY_MAX_LENGTH, TABLES_MISSING, type Currency, type TableReport } from '../database/schema.js';

export type { Currency } from '../database/schema.js';

/** Letters, digits, `_` and `-`, at most `KEY_MAX_LENGTH` characters. */
export const BROKERAGE_KEY = new RegExp(`^[A-Za-z0-9_-]{1,${String(KEY_MAX_LENGTH)}}$`);

/** A stored stock code: upper-case letters, digits, `.` and `-` (e.g. 005930, AAPL, BRK.B). */
export const BROKERAGE_ITEM = /^[A-Z0-9.-]+$/;

/** Item fields a command sets. A field left out keeps its value, or takes the column default (0, 0, USD) on insert. */
export interface ItemFields {
  quantity?: number;
  currency?: Currency;
  averageCost?: number;
}

export interface BrokerageHolding {
  symbol: string;
  quantity: number;
  currency: Currency;
  averageCost: number;
  createdAt: string;
  updatedAt: string;
}

export interface LocalBrokerage {
  key: string;
  name: string;
  deposit: number;
  currency: Currency;
  createdAt: string;
  updatedAt: string;
  /** In the order they were added. */
  items: BrokerageHolding[];
}

export interface BrokerageSummary {
  key: string;
  name: string;
  itemCount: number;
}

/** Account fields a command sets. A field left out keeps its value. */
export interface BrokerageFields {
  name?: string;
  deposit?: number;
  currency?: Currency;
}

export interface BrokerageChanges extends BrokerageFields {
  /** The new set of symbols. Symbols that stay keep their fields. */
  items?: string[];
}

/**
 * Local account storage. Every write that touches more than one row is one
 * transaction. Writes to a missing key fail with `Brokerage <key> does not exist`.
 */
export interface BrokerageRepository {
  /** Creates the missing tables and reports column mismatches in existing ones. */
  generateSchema: () => Promise<TableReport[]>;
  /** All accounts, sorted by key. */
  list: () => Promise<BrokerageSummary[]>;
  find: (key: string) => Promise<LocalBrokerage | undefined>;
  /** Fails with `Brokerage <key> already exists` when the key is taken. */
  create: (key: string, name: string, symbols: readonly string[]) => Promise<void>;
  update: (key: string, changes: BrokerageChanges) => Promise<void>;
  destroy: (key: string) => Promise<void>;
  /** Adds symbols that are not in the account yet. */
  attachItems: (key: string, symbols: readonly string[], fields: ItemFields) => Promise<void>;
  /** Sets the given fields on symbols already in the account. */
  updateItems: (key: string, symbols: readonly string[], fields: ItemFields) => Promise<void>;
  detachItems: (key: string, symbols: readonly string[]) => Promise<void>;
  close: () => Promise<void>;
}

export function brokerageMissing(key: string): Error {
  return new Error(`Brokerage ${key} does not exist`);
}

export function brokerageExists(key: string): Error {
  return new Error(`Brokerage ${key} already exists`);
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

/** Prisma's error code for a table that does not exist. */
function isMissingTable(error: unknown): boolean {
  return (error as { code?: unknown } | undefined)?.code === 'P2021';
}

/** Every method of `repository`, with a missing-table error turned into `TABLES_MISSING`. */
function translateMissingTable(repository: BrokerageRepository): BrokerageRepository {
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
  ) as unknown as BrokerageRepository;
}

/** With `create`, a missing SQLite file is created; otherwise only an existing one is opened. */
export async function openBrokerageRepository(
  config: DatabaseConfig,
  { create = false }: { create?: boolean } = {},
): Promise<BrokerageRepository> {
  if (config.kind === 'sqlite') {
    if (create) {
      createSqliteFile(config);
    }
    const { openSqliteRepository } = await import('./sqlite-repository.js');
    return translateMissingTable(openSqliteRepository(config));
  }
  const { openMysqlRepository } = await import('./mysql-repository.js');
  return translateMissingTable(await openMysqlRepository(config));
}

/** Opens the repository with `open`, runs `work`, and always closes it. */
export async function withBrokerageRepository<T>(
  open: () => Promise<BrokerageRepository>,
  work: (repository: BrokerageRepository) => Promise<T>,
): Promise<T> {
  const repository = await open();
  try {
    return await work(repository);
  } finally {
    await repository.close();
  }
}