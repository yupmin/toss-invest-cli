import { Command, InvalidArgumentError } from 'commander';
import { createApiContext, type ApiContext } from '../auth/client.js';
import {
  BOOKMARK_KEY,
  bookmarkExists,
  bookmarkMissing,
  openBookmarkRepository,
  withBookmarkRepository,
  type BookmarkFields,
  type BookmarkRepository,
  type LocalBookmark,
} from '../bookmark/repository.js';
import { loadDatabaseConfig } from '../database/config.js';
import { KEY_MAX_LENGTH, NAME_MAX_LENGTH } from '../database/schema.js';
import { addOutputOptions, defaultFormat, formatResult, type OutputOptions } from '../output/format.js';
import { FORCE_OPTION_HELP, unknownSymbols } from './stock-symbols.js';

export interface BookmarkDeps {
  isTTY: () => boolean;
  context: () => ApiContext;
  openRepository: () => Promise<BookmarkRepository>;
}

const defaultDeps: BookmarkDeps = {
  isTTY: () => process.stdout.isTTY,
  context: () => createApiContext(process.cwd()),
  openRepository: () => openBookmarkRepository(loadDatabaseConfig(process.cwd())),
};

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

function itemRows(record: LocalBookmark) {
  return record.items.map((item) => ({ symbol: item.symbol }));
}

const KEY_HELP = `bookmark key (${KEY_RULE})`;
const SYMBOLS_HELP = 'stock code, or comma-separated codes (e.g. 005930,AAPL), in any case';

export function createBookmarkCommand(deps: BookmarkDeps = defaultDeps): Command {
  async function requireBookmark(repository: BookmarkRepository, key: string): Promise<LocalBookmark> {
    const found = await repository.find(key);
    if (found === undefined) {
      throw bookmarkMissing(key);
    }
    return found;
  }

  async function requireSymbols(repository: BookmarkRepository, key: string): Promise<Set<string>> {
    return new Set((await requireBookmark(repository, key)).items.map((item) => item.symbol));
  }

  const bookmark = new Command('bookmark').description(
    'Keep named groups of saved stock codes in the configured database',
  );

  addOutputOptions(
    bookmark.command('list').description('List bookmark groups with their item counts'),
  ).action(async (options: OutputOptions) => {
    const summaries = await withBookmarkRepository(deps.openRepository, (repository) => repository.list());
    const rows = summaries.map(({ key, name, itemCount }) => ({ key, name, 'item-counts': itemCount }));
    console.log(formatResult(rows, options, deps.isTTY()));
  });

  bookmark
    .command('store')
    .description('Create a bookmark group (fails if the key exists)')
    .argument('<key>', KEY_HELP, parseKey)
    .option('--name <name>', 'display name', parseName, '')
    .action(async (key: string, options: { name: string }) => {
      await withBookmarkRepository(deps.openRepository, async (repository) => {
        if ((await repository.find(key)) !== undefined) {
          throw bookmarkExists(key);
        }
        await repository.create(key, options.name, []);
      });
      console.log(`Created bookmark ${key}${options.name === '' ? '' : ` (${options.name})`}`);
    });

  bookmark
    .command('update')
    .description("Change a bookmark group's display name")
    .argument('<key>', KEY_HELP, parseKey)
    .option('--name <name>', 'new display name ("" clears it)', parseName)
    .action(async (key: string, changes: BookmarkFields) => {
      if (changes.name === undefined) {
        throw new InvalidArgumentError('give --name.');
      }
      await withBookmarkRepository(deps.openRepository, async (repository) => {
        await requireBookmark(repository, key);
        await repository.update(key, changes);
      });
      console.log(`Updated bookmark ${key} name to "${changes.name}"`);
    });

  bookmark
    .command('destroy')
    .description('Delete a bookmark group and its symbols (needs --yes; cannot be undone)')
    .argument('<key>', KEY_HELP, parseKey)
    .option('--yes', 'confirm the deletion')
    .action(async (key: string, options: { yes?: boolean }) => {
      await withBookmarkRepository(deps.openRepository, async (repository) => {
        await requireBookmark(repository, key);
        if (options.yes !== true) {
          throw new Error(`Deleting bookmark ${key} cannot be undone. Run again with --yes to delete it.`);
        }
        await repository.destroy(key);
      });
      console.log(`Deleted bookmark ${key}`);
    });

  addOutputOptions(
    bookmark
      .command('show')
      .description("Print a bookmark group's name and its stock codes")
      .argument('<key>', KEY_HELP, parseKey),
  ).action(async (key: string, options: OutputOptions) => {
    const found = await withBookmarkRepository(deps.openRepository, (repository) =>
      requireBookmark(repository, key),
    );
    const format = options.format ?? defaultFormat(deps.isTTY());
    if (format === 'json' || options.jsonPath !== undefined) {
      const result = {
        key: found.key,
        name: found.name,
        'created-at': found.createdAt,
        'updated-at': found.updatedAt,
        items: itemRows(found),
      };
      console.log(formatResult(result, options, deps.isTTY()));
      return;
    }
    if (format === 'table') {
      console.log(`Name: ${found.name}`);
    }
    console.log(formatResult(itemRows(found), options, deps.isTTY()));
  });

  bookmark
    .command('attach-item')
    .description(
      'Add stock codes to a bookmark group, skipping codes the stocks API does not know unless --force is set',
    )
    .argument('<key>', KEY_HELP, parseKey)
    .argument('<symbols>', SYMBOLS_HELP, parseSymbols)
    .option('--force', FORCE_OPTION_HELP)
    .action(async (key: string, symbols: string[], options: { force?: boolean }) => {
      const added = await withBookmarkRepository(deps.openRepository, async (repository) => {
        const present = await requireSymbols(repository, key);
        const unknown = new Set(
          await unknownSymbols(symbols, deps.context, options.force === true ? { force: true } : {}),
        );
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
          await repository.attachItems(key, toAdd);
        }
        return toAdd;
      });
      for (const symbol of added) {
        console.log(`Added ${symbol} to bookmark ${key}`);
      }
    });

  bookmark
    .command('detach-item')
    .description('Remove stock codes from a bookmark group')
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