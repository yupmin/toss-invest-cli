import { Command, InvalidArgumentError } from 'commander';
import { callApi, createApiContext, type ApiContext } from '../auth/client.js';
import {
  BOOKMARK_SYMBOL,
  openBookmarkRepository,
  withBookmarkRepository,
  type BookmarkSymbolRepository,
} from '../bookmark/repository.js';
import { loadDatabaseConfig } from '../database/config.js';
import { addOutputOptions, formatResult, type OutputOptions } from '../output/format.js';

export interface BookmarkDeps {
  isTTY: () => boolean;
  context: () => ApiContext;
  openRepository: () => Promise<BookmarkSymbolRepository>;
}

const defaultDeps: BookmarkDeps = {
  isTTY: () => process.stdout.isTTY,
  context: () => createApiContext(process.cwd()),
  openRepository: () => openBookmarkRepository(loadDatabaseConfig(process.cwd())),
};

const SYMBOLS_PER_REQUEST = 200;
const SYMBOLS_HELP = 'stock code, or comma-separated codes (e.g. 005930,AAPL), in any case';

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

export function createBookmarkCommand(deps: BookmarkDeps = defaultDeps): Command {
  const bookmark = new Command('bookmark').description(
    'Keep a simple saved list of stock codes in the configured database',
  );

  addOutputOptions(bookmark.command('list').description('List saved stock codes')).action(
    async (options: OutputOptions) => {
      const rows = await withBookmarkRepository(deps.openRepository, async (repository) => {
        const symbols = await repository.list();
        return symbols.map(({ symbol }) => ({ symbol }));
      });
      console.log(formatResult(rows, options, deps.isTTY()));
    },
  );

  bookmark
    .command('add')
    .description('Save stock codes, skipping codes the stocks API does not know and ones already saved')
    .argument('<symbols>', SYMBOLS_HELP, parseSymbols)
    .action(async (symbols: string[]) => {
      const added = await withBookmarkRepository(deps.openRepository, async (repository) => {
        const known = await lookUpSymbols(
          symbols.filter((symbol) => BOOKMARK_SYMBOL.test(symbol)),
          deps.context(),
        );
        const toAdd: string[] = [];
        const present = new Set((await repository.list()).map((row) => row.symbol));
        for (const symbol of symbols) {
          if (!known.has(symbol)) {
            console.warn(`${symbol} is not a stock code, not saved`);
          } else if (present.has(symbol)) {
            console.warn(`${symbol} is already saved`);
          } else {
            toAdd.push(symbol);
          }
        }
        if (toAdd.length > 0) {
          return repository.add(toAdd);
        }
        return [];
      });
      for (const symbol of added) {
        console.log(`Saved ${symbol}`);
      }
    });

  bookmark
    .command('remove')
    .description('Remove stock codes from the saved list')
    .argument('<symbols>', SYMBOLS_HELP, parseSymbols)
    .action(async (symbols: string[]) => {
      const removed = await withBookmarkRepository(deps.openRepository, async (repository) => {
        const present = new Set((await repository.list()).map((row) => row.symbol));
        const toRemove: string[] = [];
        for (const symbol of symbols) {
          if (present.has(symbol)) {
            toRemove.push(symbol);
          } else {
            console.warn(`${symbol} is not saved`);
          }
        }
        if (toRemove.length > 0) {
          return repository.remove(toRemove);
        }
        return [];
      });
      for (const symbol of removed) {
        console.log(`Removed ${symbol}`);
      }
    });

  return bookmark;
}