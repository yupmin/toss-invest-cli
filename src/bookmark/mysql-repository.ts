import { PrismaMariaDb } from '@prisma/adapter-mariadb';
import { DATABASE_MYSQL_CONNECTION_TIMEZONE } from '../database/db-timezone.js';
import type { MysqlConfig } from '../database/config.js';
import {
  legacyBookmarkMigration,
  MYSQL_LEGACY_BOOKMARK_MIGRATION,
} from '../database/migrate-legacy-bookmarks.js';
import {
  columnConstraints,
  CURRENCY_LITERALS,
  foreignKey,
  type ColumnSpec,
  type ColumnTypes,
  type TableSpec,
} from '../database/schema.js';
import { PrismaClient as MysqlClient } from '../generated/mysql/client.js';
import { prismaBookmarkRepository, type BookmarkClient } from './prisma-repository.js';
import type { BookmarkSymbolRepository } from './repository.js';

const TYPES: Record<
  ColumnSpec['kind'],
  { type: (column: ColumnSpec) => string; family: readonly string[]; constraint?: string }
> = {
  id: {
    type: () => 'BIGINT UNSIGNED',
    family: ['bigint', 'int'],
    constraint: 'AUTO_INCREMENT PRIMARY KEY',
  },
  reference: { type: () => 'BIGINT UNSIGNED', family: ['bigint', 'int'] },
  string: {
    type: (column) => `VARCHAR(${String(column.kind === 'string' ? column.length : 255)})`,
    family: ['varchar', 'char', 'text', 'tinytext', 'mediumtext', 'longtext'],
  },
  float: { type: () => 'DOUBLE', family: ['double', 'float', 'decimal'] },
  currency: {
    type: () => `ENUM(${CURRENCY_LITERALS})`,
    family: ['enum', 'varchar', 'char'],
  },
  timestamp: { type: () => 'DATETIME(3)', family: ['datetime', 'timestamp'] },
};

const COLUMN_TYPES: ColumnTypes = {
  sqlType: (column) => TYPES[column.kind].type(column),
  matches: (column, actual) =>
    TYPES[column.kind].family.includes(/^\w+/.exec(actual)?.[0].toLowerCase() ?? ''),
};

const q = (identifier: string) => `\`${identifier}\``;

function createStatement(table: TableSpec): string {
  const columns = table.columns.map((column) => {
    const { constraint } = TYPES[column.kind];
    const parts = [q(column.name), COLUMN_TYPES.sqlType(column), columnConstraints(column)];
    if (constraint !== undefined) {
      parts.push(constraint);
    }
    return parts.join(' ');
  });
  const unique = table.unique.map((names) => `UNIQUE KEY (${names.map(q).join(', ')})`);
  const indexes = table.indexes.map(
    (index) => `INDEX ${q(index.name)} (${index.columns.map(q).join(', ')})`,
  );
  const references = table.references.map((reference) => foreignKey(reference, q));
  return (
    `CREATE TABLE ${q(table.name)} (\n  ${[...columns, ...unique, ...indexes, ...references].join(',\n  ')}\n)` +
    ' ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin'
  );
}

interface ColumnRow {
  name: string;
  type: string;
  nullable: string;
  default: string | null;
}

export async function openMysqlBookmarkRepository(config: MysqlConfig): Promise<BookmarkSymbolRepository> {
  const { createConnection } = await import('mariadb');
  const options = {
    host: config.host,
    ...(config.port === undefined ? {} : { port: config.port }),
    user: config.user,
    password: config.password,
    database: config.database,
    timezone: DATABASE_MYSQL_CONNECTION_TIMEZONE,
    connectTimeout: 10_000,
  };
  let settings: typeof options & { ssl?: { rejectUnauthorized: false }; allowPublicKeyRetrieval?: true } = {
    ...options,
    ssl: { rejectUnauthorized: false },
  };
  try {
    await (await createConnection(settings)).end();
  } catch (error) {
    const { code, sqlMessage } = error as { code?: unknown; sqlMessage?: unknown };
    if (code !== 'ER_SERVER_SSL_DISABLED') {
      throw typeof sqlMessage === 'string' ? new Error(sqlMessage, { cause: error }) : error;
    }
    settings = { ...options, allowPublicKeyRetrieval: true };
    try {
      await (await createConnection(settings)).end();
    } catch (retryError) {
      const retry = retryError as { sqlMessage?: unknown };
      throw typeof retry.sqlMessage === 'string'
        ? new Error(retry.sqlMessage, { cause: retryError })
        : retryError;
    }
  }
  const mysql = new MysqlClient({ adapter: new PrismaMariaDb(settings) });
  const db = mysql as unknown as BookmarkClient;
  const columns = async (table: string) =>
    (
      await mysql.$queryRawUnsafe<ColumnRow[]>(
        `SELECT COLUMN_NAME AS name, COLUMN_TYPE AS type, IS_NULLABLE AS nullable,
             COLUMN_DEFAULT AS \`default\`
           FROM information_schema.COLUMNS
           WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? ORDER BY ORDINAL_POSITION`,
        table,
      )
    ).map((row) => ({
      name: row.name,
      type: row.type,
      nullable: row.nullable === 'YES',
      default: row.default,
    }));
  return prismaBookmarkRepository(db, {
    types: COLUMN_TYPES,
    columns,
    create: async (table) => {
      await mysql.$executeRawUnsafe(createStatement(table));
    },
    migrateLegacyBookmarkTables: async () => {
      const statements = await legacyBookmarkMigration(columns, {
        sqlite: [],
        mysql: MYSQL_LEGACY_BOOKMARK_MIGRATION,
      });
      for (const statement of statements) {
        await mysql.$executeRawUnsafe(statement);
      }
    },
  });
}