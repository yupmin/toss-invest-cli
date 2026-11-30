import type { Connection, ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import type { MysqlConfig } from '../database/config.js';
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
  type BookmarkItem,
  type BookmarkRepository,
  type Currency,
  type ItemFields,
} from './repository.js';

/** MySQL type, the types an existing column may have instead, and the clause after `NOT NULL`. */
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
    type: () => `ENUM(${CURRENCIES.map((c) => `'${c}'`).join(', ')})`,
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
    const parts = [q(column.name), COLUMN_TYPES.sqlType(column), nullability(column.nullable)];
    if (constraint !== undefined) parts.push(constraint);
    return parts.join(' ');
  });
  const unique = table.unique.map((names) => `UNIQUE KEY (${names.map(q).join(', ')})`);
  const indexes = table.indexes.map(
    (index) => `INDEX ${q(index.name)} (${index.columns.map(q).join(', ')})`,
  );
  const references = table.references.map(
    ({ column, table: target }) =>
      `FOREIGN KEY (${q(column)}) REFERENCES ${q(target)} (\`id\`) ON DELETE CASCADE`,
  );
  return (
    `CREATE TABLE ${q(table.name)} (\n  ${[...columns, ...unique, ...indexes, ...references].join(',\n  ')}\n)` +
    ' ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin'
  );
}

function toItem(row: RowDataPacket): BookmarkItem {
  return {
    symbol: row.symbol as string,
    quantity: row.quantity as number | null,
    currency: row.currency as Currency | null,
    averageCost: row.average_cost as number | null,
    createdAt: (row.created_at as Date).toISOString(),
    updatedAt: (row.updated_at as Date).toISOString(),
  };
}

function translate(error: unknown): Error {
  if ((error as { code?: unknown }).code === 'ER_NO_SUCH_TABLE') {
    return new Error(TABLES_MISSING, { cause: error });
  }
  return error instanceof Error ? error : new Error(String(error));
}

async function guard<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    throw translate(error);
  }
}

export async function openMysqlRepository(config: MysqlConfig): Promise<BookmarkRepository> {
  const { createConnection } = await import('mysql2/promise');
  const options = {
    host: config.host,
    ...(config.port === undefined ? {} : { port: config.port }),
    user: config.user,
    password: config.password,
    database: config.database,
    // DATETIME values are UTC; the driver converts them to and from Date.
    timezone: 'Z',
    connectTimeout: 10_000,
  };
  // Like the mysql client's default ssl-mode=PREFERRED: encrypt when the server offers TLS,
  // without verifying its certificate. MySQL 8's caching_sha2_password refuses a plain first login.
  try {
    return mysqlRepository(await createConnection({ ...options, ssl: { rejectUnauthorized: false } }));
  } catch (error) {
    if ((error as { code?: unknown }).code !== 'HANDSHAKE_NO_SSL_SUPPORT') throw error;
    return mysqlRepository(await createConnection(options));
  }
}

function mysqlRepository(connection: Connection): BookmarkRepository {
  const rows = async (sql: string, params: unknown[] = []) =>
    (await connection.query<RowDataPacket[]>(sql, params))[0];
  const run = async (sql: string, params: unknown[] = []) =>
    (await connection.query<ResultSetHeader>(sql, params))[0];

  async function transaction(work: () => Promise<void>): Promise<void> {
    await connection.beginTransaction();
    try {
      await work();
      await connection.commit();
    } catch (error) {
      await connection.rollback();
      throw error;
    }
  }

  /** Locks the bookmark row until the transaction ends. */
  async function lockId(key: string): Promise<number | undefined> {
    const [row] = await rows('SELECT `id` FROM `bookmarks` WHERE `key` = ? FOR UPDATE', [key]);
    return row?.id as number | undefined;
  }

  async function requireId(key: string): Promise<number> {
    const id = await lockId(key);
    if (id === undefined) throw bookmarkMissing(key);
    return id;
  }

  async function insertItems(id: number, symbols: readonly string[], fields: ItemFields, at: Date) {
    for (const symbol of symbols) {
      await run(
        'INSERT INTO `bookmark_items` (`bookmark_id`, `symbol`, `quantity`, `currency`, `average_cost`, `created_at`, `updated_at`) VALUES (?, ?, ?, ?, ?, ?, ?)',
        [id, symbol, fields.quantity ?? null, fields.currency ?? null, fields.averageCost ?? null, at, at],
      );
    }
  }

  async function deleteItems(id: number, symbols: readonly string[]) {
    for (const symbol of symbols) {
      await run('DELETE FROM `bookmark_items` WHERE `bookmark_id` = ? AND `symbol` = ?', [id, symbol]);
    }
  }

  async function touch(id: number, at: Date) {
    await run('UPDATE `bookmarks` SET `updated_at` = ? WHERE `id` = ?', [at, id]);
  }

  return {
    generateSchema: () =>
      generateSchema({
        types: COLUMN_TYPES,
        columns: (table) =>
          guard(async () =>
            (
              await rows(
                `SELECT COLUMN_NAME AS name, COLUMN_TYPE AS type, IS_NULLABLE AS nullable
                 FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? ORDER BY ORDINAL_POSITION`,
                [table],
              )
            ).map((row) => ({
              name: row.name as string,
              type: row.type as string,
              nullable: row.nullable === 'YES',
            })),
          ),
        create: (table) =>
          guard(async () => {
            await run(createStatement(table));
          }),
      }),

    list: () =>
      guard(async () =>
        (
          await rows(
            `SELECT b.\`key\`, b.\`name\`, COUNT(i.\`id\`) AS item_count
             FROM \`bookmarks\` b LEFT JOIN \`bookmark_items\` i ON i.\`bookmark_id\` = b.\`id\`
             GROUP BY b.\`id\`, b.\`key\`, b.\`name\` ORDER BY b.\`key\``,
          )
        ).map((row) => ({
          key: row.key as string,
          name: row.name as string,
          itemCount: Number(row.item_count),
        })),
      ),

    find: (key) =>
      guard(async () => {
        const [row] = await rows(
          'SELECT `id`, `name`, `created_at`, `updated_at` FROM `bookmarks` WHERE `key` = ?',
          [key],
        );
        if (row === undefined) return undefined;
        const items = await rows(
          'SELECT `symbol`, `quantity`, `currency`, `average_cost`, `created_at`, `updated_at` FROM `bookmark_items` WHERE `bookmark_id` = ? ORDER BY `id`',
          [row.id],
        );
        return {
          key,
          name: row.name as string,
          createdAt: (row.created_at as Date).toISOString(),
          updatedAt: (row.updated_at as Date).toISOString(),
          items: items.map(toItem),
        };
      }),

    create: (key, name, symbols) =>
      guard(() =>
        transaction(async () => {
          if ((await lockId(key)) !== undefined) throw bookmarkExists(key);
          const at = new Date();
          const { insertId } = await run(
            'INSERT INTO `bookmarks` (`key`, `name`, `created_at`, `updated_at`) VALUES (?, ?, ?, ?)',
            [key, name, at, at],
          );
          await insertItems(insertId, symbols, {}, at);
        }),
      ),

    update: (key, changes) =>
      guard(() =>
        transaction(async () => {
          const id = await requireId(key);
          const at = new Date();
          if (changes.name !== undefined) {
            await run('UPDATE `bookmarks` SET `name` = ? WHERE `id` = ?', [changes.name, id]);
          }
          if (changes.symbols !== undefined) {
            const next = changes.symbols;
            const current = (
              await rows('SELECT `symbol` FROM `bookmark_items` WHERE `bookmark_id` = ?', [id])
            ).map((row) => row.symbol as string);
            await deleteItems(id, current.filter((symbol) => !next.includes(symbol)));
            await insertItems(id, next.filter((symbol) => !current.includes(symbol)), {}, at);
          }
          await touch(id, at);
        }),
      ),

    destroy: (key) =>
      guard(() =>
        transaction(async () => {
          await run('DELETE FROM `bookmarks` WHERE `id` = ?', [await requireId(key)]);
        }),
      ),

    attachItems: (key, symbols, fields) =>
      guard(() =>
        transaction(async () => {
          const id = await requireId(key);
          const at = new Date();
          await insertItems(id, symbols, fields, at);
          await touch(id, at);
        }),
      ),

    updateItems: (key, symbols, fields) =>
      guard(() =>
        transaction(async () => {
          const columns = itemFieldColumns(fields);
          const id = await requireId(key);
          const at = new Date();
          for (const symbol of symbols) {
            await run(
              `UPDATE \`bookmark_items\` SET ${columns.map(([column]) => `${q(column)} = ?, `).join('')}\`updated_at\` = ? WHERE \`bookmark_id\` = ? AND \`symbol\` = ?`,
              [...columns.map(([, value]) => value), at, id, symbol],
            );
          }
          await touch(id, at);
        }),
      ),

    detachItems: (key, symbols) =>
      guard(() =>
        transaction(async () => {
          const id = await requireId(key);
          await deleteItems(id, symbols);
          await touch(id, new Date());
        }),
      ),

    close: () => connection.end(),
  };
}
