import { chmodSync, existsSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import type { DatabaseSync, SQLInputValue, SQLOutputValue } from 'node:sqlite';
import type { SqliteConfig } from '../database/config.js';
import {
  CURRENCIES,
  generateSchema,
  nullability,
  TABLES_MISSING,
  type ColumnSpec,
  type ColumnTypes,
  type TableSpec,
} from '../database/schema.js';
import {
  bookmarkExists,
  bookmarkMissing,
  itemFieldColumns,
  type Bookmark,
  type BookmarkChanges,
  type BookmarkItem,
  type BookmarkRepository,
  type Currency,
  type ItemFields,
} from './repository.js';

type Row = Record<string, SQLOutputValue>;

/** SQLite type, and the column constraint that goes after `NOT NULL`, by column kind. */
const TYPES: Record<ColumnSpec['kind'], { type: string; constraint?: (column: string) => string }> = {
  id: { type: 'INTEGER', constraint: () => 'PRIMARY KEY AUTOINCREMENT' },
  reference: { type: 'INTEGER' },
  string: { type: 'TEXT' },
  float: { type: 'REAL' },
  currency: {
    type: 'TEXT',
    constraint: (column) => `CHECK (${column} IN (${CURRENCIES.map((c) => `'${c}'`).join(', ')}))`,
  },
  timestamp: { type: 'TEXT' },
};

/** SQLite's type affinity rules: a declared type belongs to one of five families. */
function affinity(declared: string): string {
  const type = declared.toUpperCase();
  if (type.includes('INT')) return 'INTEGER';
  if (/CHAR|CLOB|TEXT/.test(type)) return 'TEXT';
  if (type === '' || type.includes('BLOB')) return 'BLOB';
  if (/REAL|FLOA|DOUB/.test(type)) return 'REAL';
  return 'NUMERIC';
}

const COLUMN_TYPES: ColumnTypes = {
  sqlType: (column) => TYPES[column.kind].type,
  matches: (column, actual) => affinity(actual) === affinity(TYPES[column.kind].type),
};

const q = (identifier: string) => `"${identifier}"`;

function createStatements(table: TableSpec): string[] {
  const columns = table.columns.map((column) => {
    const { type, constraint } = TYPES[column.kind];
    const parts = [q(column.name), type, nullability(column.nullable)];
    if (constraint !== undefined) parts.push(constraint(q(column.name)));
    return parts.join(' ');
  });
  const unique = table.unique.map((names) => `UNIQUE (${names.map(q).join(', ')})`);
  const references = table.references.map(
    ({ column, table: target }) =>
      `FOREIGN KEY (${q(column)}) REFERENCES ${q(target)} ("id") ON DELETE CASCADE`,
  );
  return [
    `CREATE TABLE ${q(table.name)} (\n  ${[...columns, ...unique, ...references].join(',\n  ')}\n)`,
    ...table.indexes.map(
      (index) => `CREATE INDEX ${q(index.name)} ON ${q(table.name)} (${index.columns.map(q).join(', ')})`,
    ),
  ];
}

function toItem(row: Row): BookmarkItem {
  return {
    symbol: row.symbol as string,
    quantity: row.quantity as number | null,
    currency: row.currency as Currency | null,
    averageCost: row.average_cost as number | null,
    createdAt: row.created_at as string,
    updatedAt: row.updated_at as string,
  };
}

function translate(error: unknown): Error {
  if (!(error instanceof Error)) return new Error(String(error));
  if (error.message.startsWith('no such table:')) return new Error(TABLES_MISSING, { cause: error });
  return error;
}

/** Runs `work` synchronously and settles with its result or its translated error. */
function settle<T>(work: () => T): Promise<T> {
  try {
    return Promise.resolve(work());
  } catch (error) {
    return Promise.reject(translate(error));
  }
}

const EXPERIMENTAL_WARNING = 'SQLite is an experimental feature';

/** Node 22 warns on stderr when `node:sqlite` loads; that line would mix into command output. */
async function importSqlite(): Promise<typeof import('node:sqlite')> {
  const emitWarning = Reflect.get(process, 'emitWarning') as (...args: unknown[]) => void;
  Reflect.set(process, 'emitWarning', (warning: unknown, ...rest: unknown[]) => {
    if (String(warning).includes(EXPERIMENTAL_WARNING)) return;
    Reflect.apply(emitWarning, process, [warning, ...rest]);
  });
  try {
    return await import('node:sqlite');
  } finally {
    Reflect.set(process, 'emitWarning', emitWarning);
  }
}

export async function openSqliteRepository(config: SqliteConfig): Promise<BookmarkRepository> {
  const { DatabaseSync } = await importSqlite();
  mkdirSync(dirname(config.path), { recursive: true, mode: 0o700 });
  const created = !existsSync(config.path);
  const db = new DatabaseSync(config.path);
  if (created) chmodSync(config.path, 0o600);
  db.exec('PRAGMA foreign_keys = ON');
  return sqliteRepository(db);
}

function sqliteRepository(db: DatabaseSync): BookmarkRepository {
  const all = (sql: string, ...params: SQLInputValue[]) => db.prepare(sql).all(...params);
  const run = (sql: string, ...params: SQLInputValue[]) => db.prepare(sql).run(...params);
  const now = () => new Date().toISOString();

  function transaction(work: () => void): void {
    db.exec('BEGIN IMMEDIATE');
    try {
      work();
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }

  function findId(key: string): number | undefined {
    return db.prepare('SELECT "id" FROM "bookmarks" WHERE "key" = ?').get(key)?.id as
      | number
      | undefined;
  }

  function requireId(key: string): number {
    const id = findId(key);
    if (id === undefined) throw bookmarkMissing(key);
    return id;
  }

  function insertItems(id: number, symbols: readonly string[], fields: ItemFields, at: string) {
    const statement = db.prepare(
      `INSERT INTO "bookmark_items"
         ("bookmark_id", "symbol", "quantity", "currency", "average_cost", "created_at", "updated_at")
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    );
    for (const symbol of symbols) {
      statement.run(
        id,
        symbol,
        fields.quantity ?? null,
        fields.currency ?? null,
        fields.averageCost ?? null,
        at,
        at,
      );
    }
  }

  function deleteItems(id: number, symbols: readonly string[]) {
    const statement = db.prepare('DELETE FROM "bookmark_items" WHERE "bookmark_id" = ? AND "symbol" = ?');
    for (const symbol of symbols) statement.run(id, symbol);
  }

  function touch(id: number, at: string) {
    run('UPDATE "bookmarks" SET "updated_at" = ? WHERE "id" = ?', at, id);
  }

  return {
    generateSchema: () =>
      generateSchema({
        types: COLUMN_TYPES,
        columns: (table) =>
          settle(() =>
            all('SELECT "name", "type", "notnull", "pk" FROM pragma_table_info(?)', table).map(
              (row) => ({
                name: row.name as string,
                type: row.type as string,
                // An INTEGER PRIMARY KEY is the row id, which is never null.
                nullable: row.notnull === 0 && row.pk === 0,
              }),
            ),
          ),
        create: (table) =>
          settle(() => {
            transaction(() => {
              for (const statement of createStatements(table)) db.exec(statement);
            });
          }),
      }),

    list: () =>
      settle(() =>
        all(
          `SELECT b."key", b."name", COUNT(i."id") AS "item_count"
           FROM "bookmarks" b LEFT JOIN "bookmark_items" i ON i."bookmark_id" = b."id"
           GROUP BY b."id" ORDER BY b."key"`,
        ).map((row) => ({
          key: row.key as string,
          name: row.name as string,
          itemCount: row.item_count as number,
        })),
      ),

    find: (key) =>
      settle((): Bookmark | undefined => {
        const row = db
          .prepare('SELECT "id", "name", "created_at", "updated_at" FROM "bookmarks" WHERE "key" = ?')
          .get(key);
        if (row === undefined) return undefined;
        const items = all(
          `SELECT "symbol", "quantity", "currency", "average_cost", "created_at", "updated_at"
           FROM "bookmark_items" WHERE "bookmark_id" = ? ORDER BY "id"`,
          row.id as number,
        );
        return {
          key,
          name: row.name as string,
          createdAt: row.created_at as string,
          updatedAt: row.updated_at as string,
          items: items.map(toItem),
        };
      }),

    create: (key, name, symbols) =>
      settle(() => {
        transaction(() => {
          if (findId(key) !== undefined) throw bookmarkExists(key);
          const at = now();
          const { lastInsertRowid } = run(
            'INSERT INTO "bookmarks" ("key", "name", "created_at", "updated_at") VALUES (?, ?, ?, ?)',
            key,
            name,
            at,
            at,
          );
          insertItems(Number(lastInsertRowid), symbols, {}, at);
        });
      }),

    update: (key, changes: BookmarkChanges) =>
      settle(() => {
        transaction(() => {
          const id = requireId(key);
          const at = now();
          if (changes.name !== undefined) {
            run('UPDATE "bookmarks" SET "name" = ? WHERE "id" = ?', changes.name, id);
          }
          if (changes.symbols !== undefined) {
            const next = changes.symbols;
            const current = all('SELECT "symbol" FROM "bookmark_items" WHERE "bookmark_id" = ?', id).map(
              (row) => row.symbol as string,
            );
            deleteItems(id, current.filter((symbol) => !next.includes(symbol)));
            insertItems(id, next.filter((symbol) => !current.includes(symbol)), {}, at);
          }
          touch(id, at);
        });
      }),

    destroy: (key) =>
      settle(() => {
        run('DELETE FROM "bookmarks" WHERE "id" = ?', requireId(key));
      }),

    attachItems: (key, symbols, fields) =>
      settle(() => {
        transaction(() => {
          const id = requireId(key);
          const at = now();
          insertItems(id, symbols, fields, at);
          touch(id, at);
        });
      }),

    updateItems: (key, symbols, fields) =>
      settle(() => {
        const columns = itemFieldColumns(fields);
        transaction(() => {
          const id = requireId(key);
          const at = now();
          const statement = db.prepare(
            `UPDATE "bookmark_items" SET ${columns.map(([column]) => `${q(column)} = ?, `).join('')}"updated_at" = ?
             WHERE "bookmark_id" = ? AND "symbol" = ?`,
          );
          for (const symbol of symbols) {
            statement.run(...columns.map(([, value]) => value), at, id, symbol);
          }
          touch(id, at);
        });
      }),

    detachItems: (key, symbols) =>
      settle(() => {
        transaction(() => {
          const id = requireId(key);
          deleteItems(id, symbols);
          touch(id, now());
        });
      }),

    close: () =>
      settle(() => {
        db.close();
      }),
  };
}
