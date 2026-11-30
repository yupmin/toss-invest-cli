import type { Connection, ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import type { MysqlConfig } from '../database/config.js';
import {
  columnConstraints,
  CURRENCY_LITERALS,
  foreignKey,
  generateSchema,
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
  toItem,
  type BookmarkRepository,
  type Currency,
  type ItemFields,
} from './repository.js';

/** MySQL type, the types an existing column may have instead, and the clause after `NOT NULL` and the default. */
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
    if (constraint !== undefined) parts.push(constraint);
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

/** The driver reads DATETIME as a Date. */
const toIso = (value: unknown) => (value as Date).toISOString();

export function isMissingTable(error: unknown): boolean {
  return (error as { code?: unknown }).code === 'ER_NO_SUCH_TABLE';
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
  // without verifying its certificate, and connect in plain text when it does not.
  try {
    return mysqlRepository(await createConnection({ ...options, ssl: { rejectUnauthorized: false } }));
  } catch (error) {
    if ((error as { code?: unknown }).code !== 'HANDSHAKE_NO_SSL_SUPPORT') throw error;
    // Without TLS, a caching_sha2_password login needs the server's RSA public key, and mysql2
    // refuses to fetch it unless allowPublicKeyRetrieval is set. Trusting that unverified key is
    // the same exposure as the unverified certificate above.
    return mysqlRepository(await createConnection({ ...options, allowPublicKeyRetrieval: true }));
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

  // mysql2 expands `VALUES ?` with an array of rows, and `IN (?)` with an array.
  async function insertItems(id: number, symbols: readonly string[], fields: ItemFields, at: Date) {
    if (symbols.length === 0) return;
    const { columns, rows: values } = itemInsertRows(id, symbols, fields, at);
    await run(`INSERT INTO \`bookmark_items\` (${columns.map(q).join(', ')}) VALUES ?`, [values]);
  }

  async function deleteItems(id: number, symbols: readonly string[]) {
    if (symbols.length === 0) return;
    await run('DELETE FROM `bookmark_items` WHERE `bookmark_id` = ? AND `symbol` IN (?)', [id, symbols]);
  }

  /** Sets `columns` and `updated_at` on the bookmark. */
  async function touch(id: number, at: Date, columns: [string, number | string][] = []) {
    await run(
      `UPDATE \`bookmarks\` SET ${columns.map(([column]) => `${q(column)} = ?, `).join('')}\`updated_at\` = ? WHERE \`id\` = ?`,
      [...columns.map(([, value]) => value), at, id],
    );
  }

  return {
    generateSchema: () =>
      generateSchema({
        types: COLUMN_TYPES,
        columns: async (table) =>
          (
            await rows(
              `SELECT COLUMN_NAME AS name, COLUMN_TYPE AS type, IS_NULLABLE AS nullable,
                 COLUMN_DEFAULT AS \`default\`
               FROM information_schema.COLUMNS
               WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? ORDER BY ORDINAL_POSITION`,
              [table],
            )
          ).map((row) => ({
            name: row.name as string,
            type: row.type as string,
            nullable: row.nullable === 'YES',
            default: row.default as string | null,
          })),
        create: async (table) => {
          await run(createStatement(table));
        },
      }),

    list: async () =>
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

    find: async (key) => {
      const [row] = await rows(
        'SELECT `id`, `name`, `deposit`, `currency`, `created_at`, `updated_at` FROM `bookmarks` WHERE `key` = ?',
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
        deposit: row.deposit as number,
        currency: row.currency as Currency,
        createdAt: toIso(row.created_at),
        updatedAt: toIso(row.updated_at),
        items: items.map((item) => toItem(item, toIso)),
      };
    },

    create: (key, name, symbols) =>
      transaction(async () => {
        if ((await lockId(key)) !== undefined) throw bookmarkExists(key);
        const at = new Date();
        const { insertId } = await run(
          'INSERT INTO `bookmarks` (`key`, `name`, `created_at`, `updated_at`) VALUES (?, ?, ?, ?)',
          [key, name, at, at],
        );
        await insertItems(insertId, symbols, {}, at);
      }),

    update: (key, changes) =>
      transaction(async () => {
        const id = await requireId(key);
        const at = new Date();
        if (changes.symbols !== undefined) {
          const current = (
            await rows('SELECT `symbol` FROM `bookmark_items` WHERE `bookmark_id` = ?', [id])
          ).map((row) => row.symbol as string);
          const { added, removed } = diffSymbols(current, changes.symbols);
          await deleteItems(id, removed);
          await insertItems(id, added, {}, at);
        }
        await touch(id, at, bookmarkFieldColumns(changes));
      }),

    destroy: (key) =>
      transaction(async () => {
        await run('DELETE FROM `bookmarks` WHERE `id` = ?', [await requireId(key)]);
      }),

    attachItems: (key, symbols, fields) =>
      transaction(async () => {
        const id = await requireId(key);
        const at = new Date();
        await insertItems(id, symbols, fields, at);
        await touch(id, at);
      }),

    updateItems: (key, symbols, fields) =>
      transaction(async () => {
        const columns = itemFieldColumns(fields);
        const id = await requireId(key);
        const at = new Date();
        if (symbols.length > 0) {
          await run(
            `UPDATE \`bookmark_items\` SET ${columns.map(([column]) => `${q(column)} = ?, `).join('')}\`updated_at\` = ? WHERE \`bookmark_id\` = ? AND \`symbol\` IN (?)`,
            [...columns.map(([, value]) => value), at, id, symbols],
          );
        }
        await touch(id, at);
      }),

    detachItems: (key, symbols) =>
      transaction(async () => {
        const id = await requireId(key);
        await deleteItems(id, symbols);
        await touch(id, new Date());
      }),

    close: () => connection.end(),
  };
}
