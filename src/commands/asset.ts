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

interface AssetOptions extends OutputOptions, AccountOption {
  symbol?: string;
}

export function createAssetCommand(deps: AccountScopedDeps = defaultAccountScopedDeps): Command {
  const asset = addAccountOption(
    new Command('asset').description('Show stock holdings of an account'),
  ).option('-s, --symbol <symbol>', 'only this symbol (e.g. 005930, AAPL)');
  return addOutputOptions(asset).action((options: AssetOptions) =>
    printApiResult(
      {
        method: 'GET',
        path: '/api/v1/holdings',
        query: { symbol: options.symbol },
        headers: accountHeader(options, deps),
      },
      options,
      deps,
    ),
  );
}
