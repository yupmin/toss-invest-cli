import { Command, InvalidArgumentError } from 'commander';
import { callApi, createApiContext, type ApiContext } from '../auth/client.js';
import {
  BOOKMARK_ITEM,
  BOOKMARK_KEY,
  bookmarkExists,
  bookmarkMissing,
  openBookmarkRepository,
  withBookmarkRepository,
  type Bookmark,
  type BookmarkChanges,
  type BookmarkRepository,
  type ItemFields,
} from '../bookmark/repository.js';
import { loadBookmarkOutputTimeZone } from '../config/env.js';
import { loadDatabaseConfig } from '../database/config.js';
import { localizeDateTimes } from '../time/timezone.js';
import { CURRENCIES, KEY_MAX_LENGTH, NAME_MAX_LENGTH } from '../database/schema.js';
import { addOutputOptions, defaultFormat, formatResult, type OutputOptions } from '../output/format.js';
import { enumParser, parseDecimalNumber } from './options.js';

export interface BookmarkDeps {
  isTTY: () => boolean;
  context: () => ApiContext;
  openRepository: () => Promise<BookmarkRepository>;
  bookmarkOutputTimeZone: () => string | undefined;
}

const defaultDeps: BookmarkDeps = {
  isTTY: () => process.stdout.isTTY,
  context: () => createApiContext(process.cwd()),
  openRepository: () => openBookmarkRepository(loadDatabaseConfig(process.cwd())),
  bookmarkOutputTimeZone: () => loadBookmarkOutputTimeZone(process.cwd()),
};

const SYMBOLS_PER_REQUEST = 200;

async function lookUpSymbols(symbols: string[], ctx: ApiContext): Promise<Set<string>> {
  const found = new Set<string>();
  if (symbols.length === 0) {
    return found;
  }
  for (let start = 0; start < symbols.length; start += SYMBOLS_PER_REQUEST) {
    const batch = symbols.slice(start, start + SYMBOLS_PER_REQUEST).join(',');
    const response = await callApi<{ result: { symbol: string }[] }>(
      { method: 'GET', path: '/api/v1/stocks', query: { symbols: batch } },
      ctx,
    );
    for (const { symbol } of response.result) {
      found.add(symbol.toUpperCase());
    }
  }
  return found;
}

/** The codes the stocks API does not know, in the order given. Needs credentials only for a non-empty list. */
async function unknownSymbols(symbols: string[], context: () => ApiContext): Promise<string[]> {
  if (symbols.length === 0) {
    return [];
  }
  const found = await lookUpSymbols(
    symbols.filter((symbol) => BOOKMARK_ITEM.test(symbol)),
    context(),
  );
  return symbols.filter((symbol) => !found.has(symbol));
}

const KEY_RULE = `1 to ${String(KEY_MAX_LENGTH)} letters, digits, _ and -`;

function parseKey(value: string): string {
  if (!BOOKMARK_KEY.test(value)) {
    throw new InvalidArgumentError(`use ${KEY_RULE}.`);
  }
  return value;
}

function parseName(value: string): string {
  const name = value.trim();
  if (name.length > NAME_MAX_LENGTH) {
    throw new InvalidArgumentError(`use at most ${String(NAME_MAX_LENGTH)} characters.`);
  }
  return name;
}

function splitSymbols(value: string): string[] {
  const symbols = value.split(',').map((symbol) => symbol.trim().toUpperCase());
  return [...new Set(symbols.filter((symbol) => symbol !== ''))];
}

function parseSymbols(value: string): string[] {
  const symbols = splitSymbols(value);
  if (symbols.length === 0) {
    throw new InvalidArgumentError('give at least one stock code.');
  }
  return symbols;
}

/** The options are exactly the item fields, so a command passes them on as they are. */
function addItemFieldOptions(command: Command): Command {
  return command
    .option('--quantity <number>', 'number of shares (0 or more, fractions allowed)', parseDecimalNumber)
    .option('--average-cost <number>', 'average cost per share (0 or more)', parseDecimalNumber)
    .option(
      '--currency <currency>',
      `currency of the average cost: ${CURRENCIES.join(' or ')}`,
      enumParser(CURRENCIES),
    );
}

function itemRows(bookmark: Bookmark) {
  return bookmark.items.map((item) => ({
    symbol: item.symbol,
    quantity: item.quantity,
    currency: item.currency,
    'average-cost': item.averageCost,
  }));
}

const KEY_HELP = `bookmark key (${KEY_RULE})`;
const SYMBOLS_HELP = 'stock code, or comma-separated codes (e.g. 005930,AAPL), in any case';

export function createBookmarkCommand(deps: BookmarkDeps = defaultDeps): Command {
  async function requireBookmark(repository: BookmarkRepository, key: string): Promise<Bookmark> {
    const bookmark = await repository.find(key);
    if (bookmark === undefined) {
      throw bookmarkMissing(key);
    }
    return bookmark;
  }

  /** The codes in an existing bookmark. */
  async function requireSymbols(repository: BookmarkRepository, key: string): Promise<Set<string>> {
    return new Set((await requireBookmark(repository, key)).items.map((item) => item.symbol));
  }

  const bookmark = new Command('bookmark').description(
    'Keep named lists of stock codes, with optional holdings, in the configured database',
  );

  addOutputOptions(
    bookmark.command('list').description('List the bookmarks with their item counts'),
  ).action(async (options: OutputOptions) => {
    const summaries = await withBookmarkRepository(deps.openRepository, (repository) => repository.list());
    const rows = summaries.map(({ key, name, itemCount }) => ({ key, name, 'item-counts': itemCount }));
    console.log(formatResult(rows, options, deps.isTTY()));
  });

  bookmark
    .command('store')
    .description('Create a bookmark (fails if the key exists)')
    .argument('<key>', KEY_HELP, parseKey)
    .option('--name <name>', 'display name', parseName, '')
    .option('--items <symbols>', 'stock codes to start with, comma-separated', splitSymbols)
    .action(async (key: string, options: { name: string; items?: string[] }) => {
      const symbols = options.items ?? [];
      await withBookmarkRepository(deps.openRepository, async (repository) => {
        if ((await repository.find(key)) !== undefined) {
          throw bookmarkExists(key);
        }
        const unknown = await unknownSymbols(symbols, deps.context);
        if (unknown.length > 0) {
          throw new Error(`Not stock codes: ${unknown.join(', ')}. Bookmark ${key} was not created.`);
        }
        await repository.create(key, options.name, symbols);
      });
      console.log(`Created bookmark ${key}${options.name === '' ? '' : ` (${options.name})`}`);
      if (symbols.length > 0) {
        console.log(`Bookmark ${key} items: [${symbols.join(', ')}]`);
      }
    });

  bookmark
    .command('update')
    .description("Change a bookmark's name, deposit, currency, stock codes, or several")
    .argument('<key>', KEY_HELP, parseKey)
    .option('--name <name>', 'new display name ("" clears it)', parseName)
    .option(
      '--items <symbols>',
      'replace the stock codes, comma-separated ("" clears them); codes that stay keep their fields',
      splitSymbols,
    )
    .option('--deposit <number>', 'cash deposit (0 or more)', parseDecimalNumber)
    .option(
      '--currency <currency>',
      `currency of the deposit: ${CURRENCIES.join(' or ')}`,
      enumParser(CURRENCIES),
    )
    // The options are exactly the changes; commander leaves out the ones not given.
    .action(async (key: string, changes: BookmarkChanges) => {
      const { name, items, deposit, currency } = changes;
      if (Object.keys(changes).length === 0) {
        throw new InvalidArgumentError('give --name, --items, --deposit, --currency or several.');
      }
      await withBookmarkRepository(deps.openRepository, async (repository) => {
        await requireBookmark(repository, key);
        if (items !== undefined) {
          const unknown = await unknownSymbols(items, deps.context);
          if (unknown.length > 0) {
            throw new Error(`Not stock codes: ${unknown.join(', ')}. Bookmark ${key} was not changed.`);
          }
        }
        await repository.update(key, changes);
      });
      if (name !== undefined) {
        console.log(`Updated bookmark ${key} name to "${name}"`);
      }
      if (deposit !== undefined) {
        console.log(`Updated bookmark ${key} deposit to ${String(deposit)}`);
      }
      if (currency !== undefined) {
        console.log(`Updated bookmark ${key} currency to ${currency}`);
      }
      if (items !== undefined) {
        console.log(`Updated bookmark ${key} items to [${items.join(', ')}]`);
      }
    });

  bookmark
    .command('destroy')
    .description('Delete a bookmark and its items (needs --yes; cannot be undone)')
    .argument('<key>', KEY_HELP, parseKey)
    .option('--yes', 'confirm the deletion')
    .action(async (key: string, options: { yes?: boolean }) => {
      await withBookmarkRepository(deps.openRepository, async (repository) => {
        await requireBookmark(repository, key);
        if (options.yes !== true) {
          throw new Error(
            `Deleting bookmark ${key} cannot be undone. Run again with --yes to delete it.`,
          );
        }
        await repository.destroy(key);
      });
      console.log(`Deleted bookmark ${key}`);
    });

  addOutputOptions(
    bookmark
      .command('show')
      .description(
        "Print a bookmark's name, deposit and currency, and its items with quantity, currency and average cost",
      )
      .argument('<key>', KEY_HELP, parseKey),
  ).action(async (key: string, options: OutputOptions) => {
    const found = await withBookmarkRepository(deps.openRepository, (repository) => requireBookmark(repository, key));
    const format = options.format ?? defaultFormat(deps.isTTY());
    if (format === 'json' || options.jsonPath !== undefined) {
      let result: Record<string, unknown> = {
        key: found.key,
        name: found.name,
        deposit: found.deposit,
        currency: found.currency,
        'created-at': found.createdAt,
        'updated-at': found.updatedAt,
        items: itemRows(found),
      };
      const outputTimeZone = deps.bookmarkOutputTimeZone();
      if (outputTimeZone !== undefined) {
        result = localizeDateTimes(result, outputTimeZone) as Record<string, unknown>;
      }
      console.log(formatResult(result, options, deps.isTTY()));
      return;
    }
    // A table or CSV lists the items; the table also names the bookmark and its deposit.
    if (format === 'table') {
      console.log(`Name: ${found.name}`);
      console.log(`Deposit: ${String(found.deposit)} ${found.currency}`);
    }
    console.log(formatResult(itemRows(found), options, deps.isTTY()));
  });

  addItemFieldOptions(
    bookmark
      .command('attach-item')
      .description(
        'Add stock codes to a bookmark, skipping codes the stocks API does not know; ' +
          'the options apply to every code added',
      )
      .argument('<key>', KEY_HELP, parseKey)
      .argument('<symbols>', SYMBOLS_HELP, parseSymbols),
  ).action(async (key: string, symbols: string[], options: ItemFields) => {
    const added = await withBookmarkRepository(deps.openRepository, async (repository) => {
      const present = await requireSymbols(repository, key);
      const unknown = new Set(await unknownSymbols(symbols, deps.context));
      const toAdd: string[] = [];
      for (const symbol of symbols) {
        if (unknown.has(symbol)) {
          console.warn(`${symbol} is not a stock code, not added`);
        } else if (present.has(symbol)) {
          console.warn(`${symbol} is already in bookmark ${key}`);
        } else {
          toAdd.push(symbol);
        }
      }
      if (toAdd.length > 0) {
        await repository.attachItems(key, toAdd, options);
      }
      return toAdd;
    });
    for (const symbol of added) {
      console.log(`Added ${symbol} to bookmark ${key}`);
    }
  });

  addItemFieldOptions(
    bookmark
      .command('update-item')
      .description('Set the quantity, average cost or currency of stock codes already in a bookmark')
      .argument('<key>', KEY_HELP, parseKey)
      .argument('<symbols>', SYMBOLS_HELP, parseSymbols),
  ).action(async (key: string, symbols: string[], options: ItemFields) => {
    if (Object.keys(options).length === 0) {
      throw new InvalidArgumentError('give --quantity, --average-cost, --currency or several.');
    }
    await withBookmarkRepository(deps.openRepository, async (repository) => {
      const present = await requireSymbols(repository, key);
      const absent = symbols.filter((symbol) => !present.has(symbol));
      if (absent.length > 0) {
        throw new Error(
          `Not in bookmark ${key}: ${absent.join(', ')}. Bookmark ${key} was not changed.`,
        );
      }
      await repository.updateItems(key, symbols, options);
    });
    for (const symbol of symbols) {
      console.log(`Updated ${symbol} in bookmark ${key}`);
    }
  });

  bookmark
    .command('detach-item')
    .description('Remove stock codes from a bookmark')
    .argument('<key>', KEY_HELP, parseKey)
    .argument('<symbols>', SYMBOLS_HELP, parseSymbols)
    .action(async (key: string, symbols: string[]) => {
      const removed = await withBookmarkRepository(deps.openRepository, async (repository) => {
        const present = await requireSymbols(repository, key);
        const toRemove: string[] = [];
        for (const symbol of symbols) {
          if (present.has(symbol)) {
            toRemove.push(symbol);
          } else {
            console.warn(`${symbol} is not in bookmark ${key}`);
          }
        }
        if (toRemove.length > 0) {
          await repository.detachItems(key, toRemove);
        }
        return toRemove;
      });
      for (const symbol of removed) {
        console.log(`Removed ${symbol} from bookmark ${key}`);
      }
    });

  return bookmark;
}
