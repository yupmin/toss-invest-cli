import { Command } from 'commander';
import { addOutputOptions, type OutputOptions } from '../output/format.js';
import { defaultApiCommandDeps, printGet, type ApiCommandDeps } from './api-command.js';
import { countParser } from './options.js';

type SymbolOptions = OutputOptions & { symbol: string };

const SYMBOL = 'symbol (e.g. 005930, AAPL)';

export function createMarketDataCommand(deps: ApiCommandDeps = defaultApiCommandDeps): Command {
  const bySymbol = (name: string, path: string, description: string) => {
    const command = new Command(name)
      .description(description)
      .requiredOption('-s, --symbol <symbol>', SYMBOL);
    return addOutputOptions(command).action((options: SymbolOptions) =>
      printGet({ path, query: { symbol: options.symbol } }, options, deps),
    );
  };

  const prices = new Command('prices')
    .description('Show the current prices of symbols')
    .requiredOption('--symbols <list>', 'up to 200 comma-separated symbols (e.g. 005930,AAPL)');
  addOutputOptions(prices).action((options: OutputOptions & { symbols: string }) =>
    printGet({ path: '/api/v1/prices', query: { symbols: options.symbols } }, options, deps),
  );

  const trades = new Command('trades')
    .description('Show the latest trades of a symbol')
    .requiredOption('-s, --symbol <symbol>', SYMBOL)
    .option('--count <n>', 'trades, 1-50 (server default 50)', countParser(50));
  addOutputOptions(trades).action((options: SymbolOptions & { count?: number }) =>
    printGet({ path: '/api/v1/trades', query: { symbol: options.symbol, count: options.count } }, options, deps),
  );

  return new Command('market-data')
    .description('Show quotes, prices and trades of symbols')
    .addCommand(bySymbol('orderbook', '/api/v1/orderbook', 'Show the bid and ask levels of a symbol'))
    .addCommand(bySymbol('price-limit', '/api/v1/price-limits', 'Show the upper and lower price limits of a symbol'))
    .addCommand(prices)
    .addCommand(trades);
}
