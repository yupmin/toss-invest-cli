/**
 * The tables every database driver creates. Each driver maps a column kind to
 * its own SQL type and uses that one mapping both to create a table and to
 * check an existing one. Every column is NOT NULL.
 */
export type ColumnSpec = { name: string; default?: number | string } & (
  | { kind: 'id' | 'reference' | 'float' | 'currency' | 'timestamp' }
  | { kind: 'string'; length: number }
);

export interface TableSpec {
  name: string;
  columns: readonly ColumnSpec[];
  unique: readonly (readonly string[])[];
  references: readonly { column: string; table: string }[];
  indexes: readonly { name: string; columns: readonly string[] }[];
}

export const CURRENCIES = ['USD', 'KRW'] as const;
export type Currency = (typeof CURRENCIES)[number];

/** `'USD', 'KRW'`, for a CHECK or an ENUM. */
export const CURRENCY_LITERALS = CURRENCIES.map((currency) => `'${currency}'`).join(', ');

export const KEY_MAX_LENGTH = 64;
export const NAME_MAX_LENGTH = 255;
const SYMBOL_MAX_LENGTH = 32;

const timestamps: readonly ColumnSpec[] = [
  { name: 'created_at', kind: 'timestamp' },
  { name: 'updated_at', kind: 'timestamp' },
];

/** In creation order: a table comes after the tables it references. */
const TABLES: readonly TableSpec[] = [
  {
    name: 'brokerages',
    columns: [
      { name: 'id', kind: 'id' },
      { name: 'key', kind: 'string', length: KEY_MAX_LENGTH },
      { name: 'name', kind: 'string', length: NAME_MAX_LENGTH },
      { name: 'deposit', kind: 'float', default: 0 },
      { name: 'currency', kind: 'currency', default: 'USD' satisfies Currency },
      ...timestamps,
    ],
    unique: [['key']],
    references: [],
    indexes: [],
  },
  {
    name: 'brokerage_items',
    columns: [
      { name: 'id', kind: 'id' },
      { name: 'brokerage_id', kind: 'reference' },
      { name: 'symbol', kind: 'string', length: SYMBOL_MAX_LENGTH },
      { name: 'quantity', kind: 'float', default: 0 },
      { name: 'currency', kind: 'currency', default: 'USD' satisfies Currency },
      { name: 'average_cost', kind: 'float', default: 0 },
      ...timestamps,
    ],
    unique: [['brokerage_id', 'symbol']],
    references: [{ column: 'brokerage_id', table: 'brokerages' }],
    indexes: [{ name: 'brokerage_items_symbol', columns: ['symbol'] }],
  },
  {
    name: 'bookmark_groups',
    columns: [
      { name: 'id', kind: 'id' },
      { name: 'key', kind: 'string', length: KEY_MAX_LENGTH },
      { name: 'name', kind: 'string', length: NAME_MAX_LENGTH },
      ...timestamps,
    ],
    unique: [['key']],
    references: [],
    indexes: [],
  },
  {
    name: 'bookmark_group_items',
    columns: [
      { name: 'id', kind: 'id' },
      { name: 'group_id', kind: 'reference' },
      { name: 'symbol', kind: 'string', length: SYMBOL_MAX_LENGTH },
      ...timestamps,
    ],
    unique: [['group_id', 'symbol']],
    references: [{ column: 'group_id', table: 'bookmark_groups' }],
    indexes: [{ name: 'bookmark_group_items_symbol', columns: ['symbol'] }],
  },
];

/** A column as the database reports it. */
interface ActualColumn {
  name: string;
  type: string;
  nullable: boolean;
  /** The default as bare text (a string default without its quotes), null when there is none. */
  default: string | null;
}

export interface ColumnTypes {
  /** The SQL type `CREATE TABLE` uses for a column. */
  sqlType: (column: ColumnSpec) => string;
  /** Whether a type the database reports belongs to the family of `column`'s type. */
  matches: (column: ColumnSpec, actualType: string) => boolean;
}

/** `NOT NULL`, then the `DEFAULT` clause when the column has one. */
export function columnConstraints(column: ColumnSpec): string {
  if (column.default === undefined) {
    return 'NOT NULL';
  }
  const literal = typeof column.default === 'number' ? String(column.default) : `'${column.default}'`;
  return `NOT NULL DEFAULT ${literal}`;
}

function sameDefault(column: ColumnSpec, actual: string | null): boolean {
  return actual === (column.default === undefined ? null : String(column.default));
}

/** The `FOREIGN KEY` clause of a reference, with identifiers quoted by `q`. */
export function foreignKey(
  { column, table }: TableSpec['references'][number],
  q: (identifier: string) => string,
): string {
  return `FOREIGN KEY (${q(column)}) REFERENCES ${q(table)} (${q('id')}) ON DELETE CASCADE`;
}

/** Every difference between `actual` and `table`, one message each. */
function columnMismatches(
  table: TableSpec,
  actual: readonly ActualColumn[],
  types: ColumnTypes,
): string[] {
  const found = new Map(actual.map((column) => [column.name, column]));
  const expectedNames = new Set(table.columns.map((column) => column.name));
  const mismatches = table.columns.flatMap((column) => {
    const expected = `${types.sqlType(column)} ${columnConstraints(column)}`;
    const at = `${table.name}.${column.name}`;
    const existing = found.get(column.name);
    if (existing === undefined) {
      return [`${at}: missing, expected ${expected}`];
    }
    const problems: string[] = [];
    if (!types.matches(column, existing.type)) {
      problems.push(`${at}: type ${existing.type}, expected ${expected}`);
    }
    if (existing.nullable) {
      problems.push(`${at}: NULL, expected ${expected}`);
    }
    if (!sameDefault(column, existing.default)) {
      problems.push(`${at}: default ${existing.default ?? 'none'}, expected ${expected}`);
    }
    return problems;
  });
  const extra = actual
    .filter((column) => !expectedNames.has(column.name))
    .map((column) => `${table.name}.${column.name}: unexpected column`);
  return [...mismatches, ...extra];
}

export interface TableReport {
  table: string;
  created: boolean;
  mismatches: string[];
}

export interface SchemaDriver {
  types: ColumnTypes;
  /** The columns of `table`, or an empty list when it does not exist. */
  columns: (table: string) => Promise<ActualColumn[]>;
  /** Creates `table` with its constraints and indexes, all or nothing. */
  create: (table: TableSpec) => Promise<void>;
  /** Renames legacy portfolio tables to `brokerages` / `brokerage_items` when needed. */
  migrateLegacyBookmarkTables?: () => Promise<void>;
}

/** Creates the missing tables and checks the columns of the existing ones. */
export async function generateSchema(driver: SchemaDriver): Promise<TableReport[]> {
  if (driver.migrateLegacyBookmarkTables !== undefined) {
    await driver.migrateLegacyBookmarkTables();
  }
  const reports: TableReport[] = [];
  for (const table of TABLES) {
    const actual = await driver.columns(table.name);
    if (actual.length === 0) {
      await driver.create(table);
      reports.push({ table: table.name, created: true, mismatches: [] });
    } else {
      reports.push({
        table: table.name,
        created: false,
        mismatches: columnMismatches(table, actual, driver.types),
      });
    }
  }
  return reports;
}

export const TABLES_MISSING =
  'The database tables do not exist. Run `toss-invest-cli config database generate` first.';