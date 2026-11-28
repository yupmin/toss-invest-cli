import { Command } from 'commander';
import { addOutputOptions, type OutputOptions } from '../output/format.js';
import { defaultApiCommandDeps, printGet, type ApiCommandDeps } from './api-command.js';
import { countParser, enumParser, parseDateTime } from './options.js';

export const CANDLE_INTERVALS = ['1m', '1d'] as const;

interface Options extends OutputOptions {
  symbol: string;
  interval: string;
  count?: number;
  before?: string;
  adjusted: boolean;
}

export function createMarketDataChartCommand(deps: ApiCommandDeps = defaultApiCommandDeps): Command {
  const command = new Command('market-data-chart')
    .description('Show the candles of a symbol')
    .requiredOption('-s, --symbol <symbol>', 'symbol (e.g. 005930, AAPL)')
    .requiredOption('--interval <interval>', '1m or 1d', enumParser(CANDLE_INTERVALS))
    .option('--count <n>', 'candles, 1-200 (server default 100)', countParser(200))
    .option('--before <time>', 'latest candle, or nextBefore of the previous page', parseDateTime)
    .option('--no-adjusted', 'prices not adjusted for splits and dividends');
  return addOutputOptions(command).action((options: Options) =>
    printGet(
      {
        path: '/api/v1/candles',
        query: {
          symbol: options.symbol,
          interval: options.interval,
          count: options.count,
          before: options.before,
          adjusted: options.adjusted ? undefined : 'false',
        },
      },
      options,
      deps,
    ),
  );
}
