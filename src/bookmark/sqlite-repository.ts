import { existsSync } from 'node:fs';
import { PrismaBetterSqlite3 } from '@prisma/adapter-better-sqlite3';
import type { SqliteConfig } from '../database/config.js';
import {
  columnConstraints,
  CURRENCY_LITERALS,
  foreignKey,
  TABLES_MISSING,
  type ColumnSpec,
  type ColumnTypes,
  type TableSpec,
} from '../database/schema.js';
import { PrismaClient } from '../generated/sqlite/client.js';
import { prismaRepository } from './prisma-repository.js';
import type { BookmarkRepository } from './repository.js';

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

interface TableInfoRow {
  name: string;
  type: string;
  /** Prisma returns SQLite integers from a raw query as `bigint`. */
  notnull: bigint;
  pk: bigint;
  dflt_value: string | null;
}

/** Opens an existing file only: opening a missing one would create it, and it has no tables yet. */
export function openSqliteRepository(config: SqliteConfig): BookmarkRepository {
  if (!existsSync(config.path)) {
    throw new Error(TABLES_MISSING);
  }
  const db = new PrismaClient({ adapter: new PrismaBetterSqlite3({ url: config.path }) });
  return prismaRepository(db, {
    types: COLUMN_TYPES,
    columns: async (table) =>
      (
        await db.$queryRawUnsafe<TableInfoRow[]>(
          'SELECT "name", "type", "notnull", "pk", "dflt_value" FROM pragma_table_info(?)',
          table,
        )
      ).map((row) => ({
        name: row.name,
        type: row.type,
        // An INTEGER PRIMARY KEY is the row id, which is never null.
        nullable: row.notnull === 0n && row.pk === 0n,
        // SQLite reports a string default as its quoted SQL literal.
        default: row.dflt_value?.replace(/^'(.*)'$/, '$1') ?? null,
      })),
    create: async (table) => {
      await db.$transaction(createStatements(table).map((statement) => db.$executeRawUnsafe(statement)));
    },
  });
}
