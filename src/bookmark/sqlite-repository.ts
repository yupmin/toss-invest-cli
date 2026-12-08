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
import {
  legacyBookmarkMigration,
  SQLITE_LEGACY_BOOKMARK_MIGRATION,
} from '../database/migrate-legacy-bookmarks.js';
import { PrismaClient } from '../generated/sqlite/client.js';
import { prismaBookmarkRepository } from './prisma-repository.js';
import type { BookmarkSymbolRepository } from './repository.js';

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
  notnull: bigint;
  pk: bigint;
  dflt_value: string | null;
}

export function openSqliteBookmarkRepository(config: SqliteConfig): BookmarkSymbolRepository {
  if (!existsSync(config.path)) {
    throw new Error(TABLES_MISSING);
  }
  const db = new PrismaClient({ adapter: new PrismaBetterSqlite3({ url: config.path }) });
  const columns = async (table: string) =>
    (
      await db.$queryRawUnsafe<TableInfoRow[]>(
        'SELECT "name", "type", "notnull", "pk", "dflt_value" FROM pragma_table_info(?)',
        table,
      )
    ).map((row) => ({
      name: row.name,
      type: row.type,
      nullable: row.notnull === 0n && row.pk === 0n,
      default: row.dflt_value?.replace(/^'(.*)'$/, '$1') ?? null,
    }));
  return prismaBookmarkRepository(db, {
    types: COLUMN_TYPES,
    columns,
    create: async (table) => {
      await db.$transaction(createStatements(table).map((statement) => db.$executeRawUnsafe(statement)));
    },
    migrateLegacyBookmarkTables: async () => {
      const statements = await legacyBookmarkMigration(columns, {
        sqlite: SQLITE_LEGACY_BOOKMARK_MIGRATION,
        mysql: [],
      });
      for (const statement of statements) {
        await db.$executeRawUnsafe(statement);
      }
    },
  });
}