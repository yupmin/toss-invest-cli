import { Command } from 'commander';
import { addOutputOptions, type OutputOptions } from '../output/format.js';
import { defaultApiCommandDeps, printGet, type ApiCommandDeps } from './api-command.js';

export function createStockCommand(deps: ApiCommandDeps = defaultApiCommandDeps): Command {
  const get = new Command('get')
    .description('Show the name, market, currency and listing of symbols')
    .requiredOption('--symbols <list>', 'up to 200 comma-separated symbols (e.g. 005930,AAPL)');
  addOutputOptions(get).action((options: OutputOptions & { symbols: string }) =>
    printGet({ path: '/api/v1/stocks', query: { symbols: options.symbols } }, options, deps),
  );

  const warnings = new Command('warnings')
    .description('Show what to know before buying a symbol')
    .argument('<symbol>', 'symbol (e.g. 005930, AAPL)');
  addOutputOptions(warnings).action((symbol: string, options: OutputOptions) =>
    printGet({ path: `/api/v1/stocks/${encodeURIComponent(symbol)}/warnings` }, options, deps),
  );

  return new Command('stock')
    .description('Look up reference data of symbols')
    .addCommand(get)
    .addCommand(warnings);
}
