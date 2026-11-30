import { existsSync } from 'node:fs';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import type { SqliteConfig } from '../database/config.js';
import {
  columnConstraints,
  CURRENCY_LITERALS,
  foreignKey,
  generateSchema,
  TABLES_MISSING,
  type ColumnSpec,
  type ColumnTypes,
  type TableSpec,
} from '../database/schema.js';
import {
  bookmarkExists,
  bookmarkFieldColumns,
  bookmarkMissing,
  diffSymbols,
  itemFieldColumns,
  itemInsertRows,
  setClause,
  toBookmark,
  toSummary,
  type BookmarkRepository,
  type ItemFields,
} from './repository.js';

/** SQLite type, and the column constraint that goes after `NOT NULL` and the default, by column kind. */
const TYPES: Record<ColumnSpec['kind'], { type: string; constraint?: (column: string) => string }> = {
  id: { type: 'INTEGER', constraint: () => 'PRIMARY KEY AUTOINCREMENT' },
  reference: { type: 'INTEGER' },
  string: { type: 'TEXT' },
  float: { type: 'REAL' },
  currency: {
    type: 'TEXT',
    constraint: (column) => `CHECK (${column} IN (${CURRENCY_LITERALS}))`,
  },
  timestamp: { type: 'TEXT' },
};

/** SQLite's type affinity rules: a declared type belongs to one of five families. */
function affinity(declared: string): string {
  const type = declared.toUpperCase();
  if (type.includes('INT')) {
    return 'INTEGER';
  }
  if (/CHAR|CLOB|TEXT/.test(type)) {
    return 'TEXT';
  }
  if (type === '' || type.includes('BLOB')) {
    return 'BLOB';
  }
  if (/REAL|FLOA|DOUB/.test(type)) {
    return 'REAL';
  }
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
    const parts = [q(column.name), type, columnConstraints(column)];
    if (constraint !== undefined) {
      parts.push(constraint(q(column.name)));
    }
    return parts.join(' ');
  });
  const unique = table.unique.map((names) => `UNIQUE (${names.map(q).join(', ')})`);
  const references = table.references.map((reference) => foreignKey(reference, q));
  return [
    `CREATE TABLE ${q(table.name)} (\n  ${[...columns, ...unique, ...references].join(',\n  ')}\n)`,
    ...table.indexes.map(
      (index) => `CREATE INDEX ${q(index.name)} ON ${q(table.name)} (${index.columns.map(q).join(', ')})`,
    ),
  ];
}

/** Timestamps are stored as ISO 8601 text. */
const toIso = (value: unknown) => value as string;

export function isMissingTable(error: unknown): boolean {
  return error instanceof Error && error.message.startsWith('no such table:');
}

/** Opens an existing file only: opening a missing one would create it, and it has no tables yet. */
export function openSqliteRepository(config: SqliteConfig): BookmarkRepository {
  if (!existsSync(config.path)) {
    throw new Error(TABLES_MISSING);
  }
  const db = new DatabaseSync(config.path);
  db.exec('PRAGMA foreign_keys = ON');
  return sqliteRepository(db);
}

/**
 * `node:sqlite` is synchronous, so a failing method throws instead of returning a
 * rejected promise. `openBookmarkRepository` wraps every method, which turns the
 * throw into a rejection.
 */
function sqliteRepository(db: DatabaseSync): BookmarkRepository {
  const all = (sql: string, ...params: SQLInputValue[]) => db.prepare(sql).all(...params);
  const run = (sql: string, ...params: SQLInputValue[]) => db.prepare(sql).run(...params);
  const now = () => new Date().toISOString();

  /** Runs `work` in a transaction. Like every method here, it throws synchronously. */
  function transaction(work: () => void): Promise<void> {
    db.exec('BEGIN IMMEDIATE');
    try {
      work();
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
    return Promise.resolve();
  }

  function findId(key: string): number | undefined {
    return db.prepare('SELECT "id" FROM "bookmarks" WHERE "key" = ?').get(key)?.id as
      | number
      | undefined;
  }

  function requireId(key: string): number {
    const id = findId(key);
    if (id === undefined) {
      throw bookmarkMissing(key);
    }
    return id;
  }

  function insertItems(id: number, symbols: readonly string[], fields: ItemFields, at: string) {
    const { columns, rows } = itemInsertRows(id, symbols, fields, at);
    const statement = db.prepare(
      `INSERT INTO "bookmark_items" (${columns.map(q).join(', ')})
       VALUES (${columns.map(() => '?').join(', ')})`,
    );
    for (const row of rows) {
      statement.run(...(row as SQLInputValue[]));
    }
  }

  function deleteItems(id: number, symbols: readonly string[]) {
    const statement = db.prepare('DELETE FROM "bookmark_items" WHERE "bookmark_id" = ? AND "symbol" = ?');
    for (const symbol of symbols) {
      statement.run(id, symbol);
    }
  }

  /** Sets `columns` and `updated_at` on the bookmark. */
  function touch(id: number, at: string, columns: ReturnType<typeof bookmarkFieldColumns> = []) {
    const set = setClause(columns, at, q);
    run(`UPDATE "bookmarks" SET ${set.sql} WHERE "id" = ?`, ...(set.params as SQLInputValue[]), id);
  }

  return {
    generateSchema: () =>
      generateSchema({
        types: COLUMN_TYPES,
        columns: (table) =>
          Promise.resolve(
            all('SELECT "name", "type", "notnull", "pk", "dflt_value" FROM pragma_table_info(?)', table).map(
              (row) => ({
                name: row.name as string,
                type: row.type as string,
                // An INTEGER PRIMARY KEY is the row id, which is never null.
                nullable: row.notnull === 0 && row.pk === 0,
                // SQLite reports a string default as its quoted SQL literal.
                default: (row.dflt_value as string | null)?.replace(/^'(.*)'$/, '$1') ?? null,
              }),
            ),
          ),
        create: (table) =>
          transaction(() => {
            for (const statement of createStatements(table)) {
              db.exec(statement);
            }
          }),
      }),

    list: () =>
      Promise.resolve(
        all(
          `SELECT b."key", b."name", COUNT(i."id") AS "item_count"
           FROM "bookmarks" b LEFT JOIN "bookmark_items" i ON i."bookmark_id" = b."id"
           GROUP BY b."id" ORDER BY b."key"`,
        ).map(toSummary),
      ),

    find: (key) => {
      const row = db
        .prepare(
          'SELECT "id", "name", "deposit", "currency", "created_at", "updated_at" FROM "bookmarks" WHERE "key" = ?',
        )
        .get(key);
      if (row === undefined) {
        return Promise.resolve(undefined);
      }
      const items = all(
        `SELECT "symbol", "quantity", "currency", "average_cost", "created_at", "updated_at"
         FROM "bookmark_items" WHERE "bookmark_id" = ? ORDER BY "id"`,
        row.id as number,
      );
      return Promise.resolve(toBookmark(key, row, items, toIso));
    },

    create: (key, name, symbols) =>
      transaction(() => {
        if (findId(key) !== undefined) {
          throw bookmarkExists(key);
        }
        const at = now();
        const { lastInsertRowid } = run(
          'INSERT INTO "bookmarks" ("key", "name", "created_at", "updated_at") VALUES (?, ?, ?, ?)',
          key,
          name,
          at,
          at,
        );
        insertItems(Number(lastInsertRowid), symbols, {}, at);
      }),

    update: (key, changes) =>
      transaction(() => {
        const id = requireId(key);
        const at = now();
        if (changes.items !== undefined) {
          const current = all('SELECT "symbol" FROM "bookmark_items" WHERE "bookmark_id" = ?', id).map(
            (row) => row.symbol as string,
          );
          const { added, removed } = diffSymbols(current, changes.items);
          deleteItems(id, removed);
          insertItems(id, added, {}, at);
        }
        touch(id, at, bookmarkFieldColumns(changes));
      }),

    destroy: (key) =>
      transaction(() => {
        run('DELETE FROM "bookmarks" WHERE "id" = ?', requireId(key));
      }),

    attachItems: (key, symbols, fields) =>
      transaction(() => {
        const id = requireId(key);
        const at = now();
        insertItems(id, symbols, fields, at);
        touch(id, at);
      }),

    updateItems: (key, symbols, fields) =>
      transaction(() => {
        const id = requireId(key);
        const at = now();
        const set = setClause(itemFieldColumns(fields), at, q);
        const statement = db.prepare(
          `UPDATE "bookmark_items" SET ${set.sql} WHERE "bookmark_id" = ? AND "symbol" = ?`,
        );
        for (const symbol of symbols) {
          statement.run(...(set.params as SQLInputValue[]), id, symbol);
        }
        touch(id, at);
      }),

    detachItems: (key, symbols) =>
      transaction(() => {
        const id = requireId(key);
        deleteItems(id, symbols);
        touch(id, now());
      }),

    close: () => {
      db.close();
      return Promise.resolve();
    },
  };
}
