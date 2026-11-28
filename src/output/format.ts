import { InvalidArgumentError, Option, type Command } from 'commander';

export const FORMATS = ['table', 'json', 'csv'] as const;
export type Format = (typeof FORMATS)[number];

/** A terminal gets a table; a pipe or file gets JSON. */
export function defaultFormat(isTTY: boolean): Format {
  return isTTY ? 'table' : 'json';
}

export interface OutputOptions {
  format?: Format;
  jsonPath?: string;
  columns?: string[];
}

function parseColumns(value: string): string[] {
  const names = value.split(',').map((name) => name.trim()).filter((name) => name !== '');
  if (names.length === 0) throw new InvalidArgumentError('give at least one column name.');
  return names;
}

/** Adds `--format`, `--json-path` and `--columns` to an API command. */
export function addOutputOptions(command: Command): Command {
  return command
    .addOption(
      new Option('--format <format>', 'output format (default: table on a TTY, json otherwise)').choices(
        FORMATS,
      ),
    )
    .option('--json-path <path>', 'show only this node of the result (e.g. $.items, $.items[0])')
    .option('--columns <names>', 'comma-separated columns to keep (e.g. symbol,name)', parseColumns);
}

type Row = Record<string, unknown>;

const PATH_STEP = /\.([^.[\]]+)|\[(\d+)\]/gy;

/** Resolves a JSONPath subset, `$` followed by `.key` and `[index]` steps, against the result. */
export function selectPath(result: unknown, path: string): unknown {
  if (!path.startsWith('$')) throw new Error(`JSON path must start with $: ${path}`);
  let node = result;
  PATH_STEP.lastIndex = 1;
  for (let match = PATH_STEP.exec(path); match !== null; match = PATH_STEP.exec(path)) {
    const [, key, index] = match;
    const step = key ?? Number(index);
    if (typeof node !== 'object' || node === null || !(step in node)) {
      throw new Error(`JSON path ${path} not found in the result`);
    }
    node = (node as Record<string | number, unknown>)[step];
    if (PATH_STEP.lastIndex === path.length) return node;
  }
  if (path.length > 1) throw new Error(`Unsupported JSON path: ${path}`);
  return node;
}

function isRecord(value: unknown): value is Row {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** An array is one row per element, an object is one row, anything else is a `value` row. */
function toRows(result: unknown): Row[] {
  const items = Array.isArray(result) ? (result as unknown[]) : [result];
  return items.map((item) => (isRecord(item) ? item : { value: item }));
}

function columnsOf(rows: Row[], only?: string[]): string[] {
  return only ?? [...new Set(rows.flatMap((row) => Object.keys(row)))];
}

function pick(value: unknown, columns: string[]): unknown {
  if (!isRecord(value)) return value;
  return Object.fromEntries(columns.filter((column) => column in value).map((column) => [column, value[column]]));
}

/** Nested objects and arrays do not fit a cell, so they show as `[object]`. */
function cell(value: unknown): string {
  if (typeof value === 'object' && value !== null) return '[object]';
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean' || typeof value === 'bigint') {
    return String(value);
  }
  return '';
}

const WIDE = /[ᄀ-ᅟ⺀-꓏가-힣豈-﫿︰-﹏＀-｠￠-￦]/u;

/** Terminal columns a string takes up. Hangul and CJK characters take two. */
function displayWidth(text: string): number {
  let width = 0;
  for (const char of text) width += WIDE.test(char) ? 2 : 1;
  return width;
}

function pad(text: string, width: number): string {
  return text + ' '.repeat(width - displayWidth(text));
}

function renderTable(rows: Row[], only?: string[]): string {
  if (rows.length === 0) return '(no rows)';
  const columns = columnsOf(rows, only);
  const body = rows.map((row) => columns.map((column) => cell(row[column])));
  const widths = columns.map((column, i) =>
    Math.max(displayWidth(column), ...body.map((line) => displayWidth(line[i] ?? ''))),
  );
  const line = (cells: string[]) =>
    cells.map((text, i) => pad(text, widths[i] ?? 0)).join('  ').trimEnd();
  return [line(columns), line(widths.map((width) => '-'.repeat(width))), ...body.map(line)].join('\n');
}

function csvField(text: string): string {
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

function renderCsv(rows: Row[], only?: string[]): string {
  if (rows.length === 0) return '';
  const columns = columnsOf(rows, only);
  return [columns, ...rows.map((row) => columns.map((column) => cell(row[column])))]
    .map((fields) => fields.map(csvField).join(','))
    .join('\n');
}

export function render(result: unknown, format: Format, columns?: string[]): string {
  switch (format) {
    case 'json': {
      const value =
        columns === undefined
          ? result
          : Array.isArray(result)
            ? result.map((item: unknown) => pick(item, columns))
            : pick(result, columns);
      return JSON.stringify(value, null, 2);
    }
    case 'csv':
      return renderCsv(toRows(result), columns);
    case 'table':
      return renderTable(toRows(result), columns);
  }
}

/** Applies `--json-path`, then renders with `--format` (or the TTY default) and `--columns`. */
export function formatResult(result: unknown, options: OutputOptions, isTTY: boolean): string {
  const node = options.jsonPath === undefined ? result : selectPath(result, options.jsonPath);
  return render(node, options.format ?? defaultFormat(isTTY), options.columns);
}
