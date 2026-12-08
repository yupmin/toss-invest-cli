import { Command, InvalidArgumentError } from 'commander';
import { callApi, createApiContext, type ApiContext } from '../auth/client.js';
import {
  ACCOUNT_ITEM,
  ACCOUNT_KEY,
  accountExists,
  accountMissing,
  openAccountRepository,
  withAccountRepository,
  type LocalAccount,
  type AccountChanges,
  type AccountRepository,
  type ItemFields,
} from '../account/repository.js';
import { loadAccountOutputTimeZone } from '../config/env.js';
import { loadDatabaseConfig } from '../database/config.js';
import { localizeDateTimes } from '../time/timezone.js';
import { CURRENCIES, KEY_MAX_LENGTH, NAME_MAX_LENGTH } from '../database/schema.js';
import { addOutputOptions, defaultFormat, formatResult, type OutputOptions } from '../output/format.js';
import { enumParser, parseDecimalNumber } from './options.js';

export interface AccountDeps {
  isTTY: () => boolean;
  context: () => ApiContext;
  openRepository: () => Promise<AccountRepository>;
  accountOutputTimeZone: () => string | undefined;
}

const defaultDeps: AccountDeps = {
  isTTY: () => process.stdout.isTTY,
  context: () => createApiContext(process.cwd()),
  openRepository: () => openAccountRepository(loadDatabaseConfig(process.cwd())),
  accountOutputTimeZone: () => loadAccountOutputTimeZone(process.cwd()),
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
    symbols.filter((symbol) => ACCOUNT_ITEM.test(symbol)),
    context(),
  );
  return symbols.filter((symbol) => !found.has(symbol));
}

const KEY_RULE = `1 to ${String(KEY_MAX_LENGTH)} letters, digits, _ and -`;

function parseKey(value: string): string {
  if (!ACCOUNT_KEY.test(value)) {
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

function itemRows(record: LocalAccount) {
  return record.items.map((item) => ({
    symbol: item.symbol,
    quantity: item.quantity,
    currency: item.currency,
    'average-cost': item.averageCost,
  }));
}

const KEY_HELP = `account key (${KEY_RULE})`;
const SYMBOLS_HELP = 'stock code, or comma-separated codes (e.g. 005930,AAPL), in any case';

export function createAccountCommand(deps: AccountDeps = defaultDeps): Command {
  async function requireAccount(repository: AccountRepository, key: string): Promise<LocalAccount> {
    const found = await repository.find(key);
    if (found === undefined) {
      throw accountMissing(key);
    }
    return found;
  }

  /** The codes in an existing account. */
  async function requireSymbols(repository: AccountRepository, key: string): Promise<Set<string>> {
    return new Set((await requireAccount(repository, key)).items.map((item) => item.symbol));
  }

  const account = new Command('account').description(
    'Keep named local accounts of stock codes, with optional holdings, in the configured database',
  );

  addOutputOptions(
    account.command('list').description('List the local accounts with their item counts'),
  ).action(async (options: OutputOptions) => {
    const summaries = await withAccountRepository(deps.openRepository, (repository) => repository.list());
    const rows = summaries.map(({ key, name, itemCount }) => ({ key, name, 'item-counts': itemCount }));
    console.log(formatResult(rows, options, deps.isTTY()));
  });

  account
    .command('store')
    .description('Create a local account (fails if the key exists)')
    .argument('<key>', KEY_HELP, parseKey)
    .option('--name <name>', 'display name', parseName, '')
    .option('--items <symbols>', 'stock codes to start with, comma-separated', splitSymbols)
    .action(async (key: string, options: { name: string; items?: string[] }) => {
      const symbols = options.items ?? [];
      await withAccountRepository(deps.openRepository, async (repository) => {
        if ((await repository.find(key)) !== undefined) {
          throw accountExists(key);
        }
        const unknown = await unknownSymbols(symbols, deps.context);
        if (unknown.length > 0) {
          throw new Error(`Not stock codes: ${unknown.join(', ')}. Account ${key} was not created.`);
        }
        await repository.create(key, options.name, symbols);
      });
      console.log(`Created account ${key}${options.name === '' ? '' : ` (${options.name})`}`);
      if (symbols.length > 0) {
        console.log(`Account ${key} items: [${symbols.join(', ')}]`);
      }
    });

  account
    .command('update')
    .description("Change an account's name, deposit, currency, stock codes, or several")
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
    .action(async (key: string, changes: AccountChanges) => {
      const { name, items, deposit, currency } = changes;
      if (Object.keys(changes).length === 0) {
        throw new InvalidArgumentError('give --name, --items, --deposit, --currency or several.');
      }
      await withAccountRepository(deps.openRepository, async (repository) => {
        await requireAccount(repository, key);
        if (items !== undefined) {
          const unknown = await unknownSymbols(items, deps.context);
          if (unknown.length > 0) {
            throw new Error(`Not stock codes: ${unknown.join(', ')}. Account ${key} was not changed.`);
          }
        }
        await repository.update(key, changes);
      });
      if (name !== undefined) {
        console.log(`Updated account ${key} name to "${name}"`);
      }
      if (deposit !== undefined) {
        console.log(`Updated account ${key} deposit to ${String(deposit)}`);
      }
      if (currency !== undefined) {
        console.log(`Updated account ${key} currency to ${currency}`);
      }
      if (items !== undefined) {
        console.log(`Updated account ${key} items to [${items.join(', ')}]`);
      }
    });

  account
    .command('destroy')
    .description('Delete a local account and its items (needs --yes; cannot be undone)')
    .argument('<key>', KEY_HELP, parseKey)
    .option('--yes', 'confirm the deletion')
    .action(async (key: string, options: { yes?: boolean }) => {
      await withAccountRepository(deps.openRepository, async (repository) => {
        await requireAccount(repository, key);
        if (options.yes !== true) {
          throw new Error(
            `Deleting account ${key} cannot be undone. Run again with --yes to delete it.`,
          );
        }
        await repository.destroy(key);
      });
      console.log(`Deleted account ${key}`);
    });

  addOutputOptions(
    account
      .command('show')
      .description(
        "Print an account's name, deposit and currency, and its items with quantity, currency and average cost",
      )
      .argument('<key>', KEY_HELP, parseKey),
  ).action(async (key: string, options: OutputOptions) => {
    const found = await withAccountRepository(deps.openRepository, (repository) => requireAccount(repository, key));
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
      const outputTimeZone = deps.accountOutputTimeZone();
      if (outputTimeZone !== undefined) {
        result = localizeDateTimes(result, outputTimeZone) as Record<string, unknown>;
      }
      console.log(formatResult(result, options, deps.isTTY()));
      return;
    }
    // A table or CSV lists the items; the table also names the account and its deposit.
    if (format === 'table') {
      console.log(`Name: ${found.name}`);
      console.log(`Deposit: ${String(found.deposit)} ${found.currency}`);
    }
    console.log(formatResult(itemRows(found), options, deps.isTTY()));
  });

  addItemFieldOptions(
    account
      .command('attach-item')
      .description(
        'Add stock codes to an account, skipping codes the stocks API does not know; ' +
          'the options apply to every code added',
      )
      .argument('<key>', KEY_HELP, parseKey)
      .argument('<symbols>', SYMBOLS_HELP, parseSymbols),
  ).action(async (key: string, symbols: string[], options: ItemFields) => {
    const added = await withAccountRepository(deps.openRepository, async (repository) => {
      const present = await requireSymbols(repository, key);
      const unknown = new Set(await unknownSymbols(symbols, deps.context));
      const toAdd: string[] = [];
      for (const symbol of symbols) {
        if (unknown.has(symbol)) {
          console.warn(`${symbol} is not a stock code, not added`);
        } else if (present.has(symbol)) {
          console.warn(`${symbol} is already in account ${key}`);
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
      console.log(`Added ${symbol} to account ${key}`);
    }
  });

  addItemFieldOptions(
    account
      .command('update-item')
      .description('Set the quantity, average cost or currency of stock codes already in an account')
      .argument('<key>', KEY_HELP, parseKey)
      .argument('<symbols>', SYMBOLS_HELP, parseSymbols),
  ).action(async (key: string, symbols: string[], options: ItemFields) => {
    if (Object.keys(options).length === 0) {
      throw new InvalidArgumentError('give --quantity, --average-cost, --currency or several.');
    }
    await withAccountRepository(deps.openRepository, async (repository) => {
      const present = await requireSymbols(repository, key);
      const absent = symbols.filter((symbol) => !present.has(symbol));
      if (absent.length > 0) {
        throw new Error(
          `Not in account ${key}: ${absent.join(', ')}. Account ${key} was not changed.`,
        );
      }
      await repository.updateItems(key, symbols, options);
    });
    for (const symbol of symbols) {
      console.log(`Updated ${symbol} in account ${key}`);
    }
  });

  account
    .command('detach-item')
    .description('Remove stock codes from an account')
    .argument('<key>', KEY_HELP, parseKey)
    .argument('<symbols>', SYMBOLS_HELP, parseSymbols)
    .action(async (key: string, symbols: string[]) => {
      const removed = await withAccountRepository(deps.openRepository, async (repository) => {
        const present = await requireSymbols(repository, key);
        const toRemove: string[] = [];
        for (const symbol of symbols) {
          if (present.has(symbol)) {
            toRemove.push(symbol);
          } else {
            console.warn(`${symbol} is not in account ${key}`);
          }
        }
        if (toRemove.length > 0) {
          await repository.detachItems(key, toRemove);
        }
        return toRemove;
      });
      for (const symbol of removed) {
        console.log(`Removed ${symbol} from account ${key}`);
      }
    });

  return account;
}
