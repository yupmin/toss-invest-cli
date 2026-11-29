import { Command, InvalidArgumentError } from 'commander';
import { callApi, createApiContext, type ApiContext } from '../auth/client.js';
import {
  BOOKMARK_ITEM,
  BOOKMARK_KEY,
  createBookmark,
  deleteBookmark,
  listBookmarks,
  readBookmark,
  writeBookmark,
} from '../bookmark/store.js';
import { addOutputOptions, formatResult, type OutputOptions } from '../output/format.js';

export interface BookmarkDeps {
  cwd: () => string;
  isTTY: () => boolean;
  context: () => ApiContext;
}

const defaultDeps: BookmarkDeps = {
  cwd: () => process.cwd(),
  isTTY: () => process.stdout.isTTY,
  context: () => createApiContext(process.cwd()),
};

const SYMBOLS_PER_REQUEST = 200;

/**
 * Looks the upper-case codes up with `GET /api/v1/stocks`, which leaves out
 * unknown symbols. Returns the found symbols in upper case.
 */
async function lookUpSymbols(codes: string[], ctx: ApiContext): Promise<Set<string>> {
  const found = new Set<string>();
  if (codes.length === 0) return found;
  for (let start = 0; start < codes.length; start += SYMBOLS_PER_REQUEST) {
    const symbols = codes.slice(start, start + SYMBOLS_PER_REQUEST).join(',');
    const response = await callApi<{ result: { symbol: string }[] }>(
      { method: 'GET', path: '/api/v1/stocks', query: { symbols } },
      ctx,
    );
    for (const { symbol } of response.result) found.add(symbol.toUpperCase());
  }
  return found;
}

function parseKey(value: string): string {
  if (!BOOKMARK_KEY.test(value)) {
    throw new InvalidArgumentError('use only letters, digits, _ and -.');
  }
  return value;
}

function parseCode(value: string): string {
  const code = value.trim().toUpperCase();
  if (code === '') throw new InvalidArgumentError('must not be empty.');
  return code;
}

/** Trimmed, upper-cased codes without empty entries or repeats. */
function splitCodes(value: string): string[] {
  const codes = value.split(',').map((code) => code.trim().toUpperCase());
  return [...new Set(codes.filter((code) => code !== ''))];
}

function parseCodes(value: string): string[] {
  const codes = splitCodes(value);
  if (codes.length === 0) throw new InvalidArgumentError('give at least one stock code.');
  return codes;
}

const KEY_HELP = 'bookmark key (letters, digits, _ and -)';

export function createBookmarkCommand(deps: BookmarkDeps = defaultDeps): Command {
  const bookmark = new Command('bookmark').description(
    'Keep named lists of stock codes in ./.state-dir',
  );

  addOutputOptions(
    bookmark.command('list').description('List the bookmarks with their item counts'),
  ).action((options: OutputOptions) => {
    console.log(formatResult(listBookmarks(deps.cwd()), options, deps.isTTY()));
  });

  bookmark
    .command('store')
    .description('Create an empty bookmark (fails if the key exists)')
    .argument('<key>', KEY_HELP, parseKey)
    .option('--name <name>', 'display name', (value: string) => value.trim(), '')
    .action((key: string, options: { name: string }) => {
      createBookmark(deps.cwd(), key, options.name);
      console.log(`Created bookmark ${key}${options.name === '' ? '' : ` (${options.name})`}`);
    });

  bookmark
    .command('update')
    .description("Change a bookmark's name, its stock codes, or both")
    .argument('<key>', KEY_HELP, parseKey)
    .option('--name <name>', 'new display name ("" clears it)', (value: string) => value.trim())
    .option('--items <codes>', 'replace the stock codes, comma-separated ("" clears them)', splitCodes)
    .action(async (key: string, options: { name?: string; items?: string[] }) => {
      if (options.name === undefined && options.items === undefined) {
        throw new InvalidArgumentError('give --name, --items or both.');
      }
      const dir = deps.cwd();
      const current = readBookmark(dir, key);
      if (options.items !== undefined) {
        const items = options.items;
        const found = await lookUpSymbols(
          items.filter((code) => BOOKMARK_ITEM.test(code)),
          deps.context(),
        );
        const unknown = items.filter((code) => !found.has(code));
        if (unknown.length > 0) {
          throw new Error(
            `Not stock codes: ${unknown.join(', ')}. Bookmark ${key} was not changed.`,
          );
        }
      }
      const next = { name: options.name ?? current.name, items: options.items ?? current.items };
      writeBookmark(dir, key, next);
      if (options.name !== undefined) console.log(`Updated bookmark ${key} name to "${next.name}"`);
      if (options.items !== undefined) {
        console.log(`Updated bookmark ${key} items to [${next.items.join(', ')}]`);
      }
    });

  bookmark
    .command('destroy')
    .description('Delete a bookmark (needs --yes; cannot be undone)')
    .argument('<key>', KEY_HELP, parseKey)
    .option('--yes', 'confirm the deletion')
    .action((key: string, options: { yes?: boolean }) => {
      const dir = deps.cwd();
      readBookmark(dir, key);
      if (options.yes !== true) {
        throw new Error(
          `Deleting bookmark ${key} cannot be undone. Run again with --yes to delete it.`,
        );
      }
      deleteBookmark(dir, key);
      console.log(`Deleted bookmark ${key}`);
    });

  bookmark
    .command('show')
    .description("Print a bookmark's name and stock codes")
    .argument('<key>', KEY_HELP, parseKey)
    .action((key: string) => {
      const { name, items } = readBookmark(deps.cwd(), key);
      console.log(`Name: ${name}`);
      console.log(items.length === 0 ? '(no items)' : items.join('\n'));
    });

  bookmark
    .command('attach-item')
    .description('Add stock codes to a bookmark, skipping codes the stocks API does not know')
    .argument('<key>', KEY_HELP, parseKey)
    .argument('<codes>', 'stock code, or comma-separated codes (e.g. 005930,AAPL)', parseCodes)
    .action(async (key: string, codes: string[]) => {
      const dir = deps.cwd();
      const current = readBookmark(dir, key);
      const found = await lookUpSymbols(
        codes.filter((code) => BOOKMARK_ITEM.test(code)),
        deps.context(),
      );
      const added: string[] = [];
      for (const code of codes) {
        if (!found.has(code)) {
          console.warn(`${code} is not a stock code, not added`);
        } else if (current.items.includes(code)) {
          console.warn(`${code} is already in bookmark ${key}`);
        } else {
          added.push(code);
        }
      }
      if (added.length === 0) return;
      writeBookmark(dir, key, { ...current, items: [...current.items, ...added] });
      for (const code of added) console.log(`Added ${code} to bookmark ${key}`);
    });

  bookmark
    .command('detach-item')
    .description('Remove a stock code from a bookmark')
    .argument('<key>', KEY_HELP, parseKey)
    .argument('<code>', 'stock code (any case)', parseCode)
    .action((key: string, code: string) => {
      const dir = deps.cwd();
      const current = readBookmark(dir, key);
      if (!current.items.includes(code)) {
        console.warn(`${code} is not in bookmark ${key}`);
        return;
      }
      writeBookmark(dir, key, { ...current, items: current.items.filter((item) => item !== code) });
      console.log(`Removed ${code} from bookmark ${key}`);
    });

  return bookmark;
}
