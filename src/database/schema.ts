/**
 * The tables every database driver creates. Each driver maps a column kind to
 * its own SQL type and uses that one mapping both to create a table and to
 * check an existing one.
 */
export type ColumnSpec = { name: string; nullable: boolean } & (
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
  { name: 'created_at', kind: 'timestamp', nullable: false },
  { name: 'updated_at', kind: 'timestamp', nullable: false },
];

/** In creation order: a table comes after the tables it references. */
export const TABLES: readonly TableSpec[] = [
  {
    name: 'bookmarks',
    columns: [
      { name: 'id', kind: 'id', nullable: false },
      { name: 'key', kind: 'string', length: KEY_MAX_LENGTH, nullable: false },
      { name: 'name', kind: 'string', length: NAME_MAX_LENGTH, nullable: false },
      ...timestamps,
    ],
    unique: [['key']],
    references: [],
    indexes: [],
  },
  {
    name: 'bookmark_items',
    columns: [
      { name: 'id', kind: 'id', nullable: false },
      { name: 'bookmark_id', kind: 'reference', nullable: false },
      { name: 'symbol', kind: 'string', length: SYMBOL_MAX_LENGTH, nullable: false },
      { name: 'quantity', kind: 'float', nullable: true },
      { name: 'currency', kind: 'currency', nullable: true },
      { name: 'average_cost', kind: 'float', nullable: true },
      ...timestamps,
    ],
    unique: [['bookmark_id', 'symbol']],
    references: [{ column: 'bookmark_id', table: 'bookmarks' }],
    indexes: [{ name: 'bookmark_items_symbol', columns: ['symbol'] }],
  },
];

/** A column as the database reports it. */
interface ActualColumn {
  name: string;
  type: string;
  nullable: boolean;
}

export interface ColumnTypes {
  /** The SQL type `CREATE TABLE` uses for a column. */
  sqlType: (column: ColumnSpec) => string;
  /** Whether a type the database reports belongs to the family of `column`'s type. */
  matches: (column: ColumnSpec, actualType: string) => boolean;
}

export function nullability(nullable: boolean): string {
  return nullable ? 'NULL' : 'NOT NULL';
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
    const expected = `${types.sqlType(column)} ${nullability(column.nullable)}`;
    const at = `${table.name}.${column.name}`;
    const existing = found.get(column.name);
    if (existing === undefined) return [`${at}: missing, expected ${expected}`];
    const problems: string[] = [];
    if (!types.matches(column, existing.type)) {
      problems.push(`${at}: type ${existing.type}, expected ${expected}`);
    }
    if (existing.nullable !== column.nullable) {
      problems.push(`${at}: ${nullability(existing.nullable)}, expected ${expected}`);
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

interface SchemaDriver {
  types: ColumnTypes;
  /** The columns of `table`, or an empty list when it does not exist. */
  columns: (table: string) => Promise<ActualColumn[]>;
  /** Creates `table` with its constraints and indexes, all or nothing. */
  create: (table: TableSpec) => Promise<void>;
}

/** Creates the missing tables and checks the columns of the existing ones. */
export async function generateSchema(driver: SchemaDriver): Promise<TableReport[]> {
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
  'The bookmark tables do not exist. Run `toss-invest-cli config database generate` first.';
