import { Command } from 'commander';
import { addOutputOptions, type OutputOptions } from '../output/format.js';
import {
  accountHeader,
  addAccountOption,
  defaultAccountScopedDeps,
  type AccountOption,
  type AccountScopedDeps,
} from './account-option.js';
import { printApiResult } from './api-command.js';
import { enumParser } from './options.js';

const CURRENCIES = ['KRW', 'USD'] as const;

type Options = OutputOptions & AccountOption;

export function createOrderInfoCommand(deps: AccountScopedDeps = defaultAccountScopedDeps): Command {
  const get = (path: string, options: Options, query: Record<string, string> = {}) =>
    printApiResult({ method: 'GET', path, query, headers: accountHeader(options, deps) }, options, deps);

  const buyingPower = addAccountOption(
    new Command('buying-power').description('Show the cash available to buy, without margin'),
  ).requiredOption('-c, --currency <currency>', 'KRW or USD', enumParser(CURRENCIES));
  addOutputOptions(buyingPower).action((options: Options & { currency: string }) =>
    get('/api/v1/buying-power', options, { currency: options.currency }),
  );

  const sellableQuantity = addAccountOption(
    new Command('sellable-quantity').description('Show how many shares of a symbol can be sold'),
  ).requiredOption('-s, --symbol <symbol>', 'symbol (e.g. 005930, AAPL)');
  addOutputOptions(sellableQuantity).action((options: Options & { symbol: string }) =>
    get('/api/v1/sellable-quantity', options, { symbol: options.symbol }),
  );

  const commissions = addAccountOption(
    new Command('commissions').description('Show the commission rates per market'),
  );
  addOutputOptions(commissions).action((options: Options) => get('/api/v1/commissions', options));

  return new Command('order-info')
    .description('Show what an account can order')
    .addCommand(buyingPower)
    .addCommand(sellableQuantity)
    .addCommand(commissions);
}
