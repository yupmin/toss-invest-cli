import { Command } from 'commander';
import { addOutputOptions, type OutputOptions } from '../output/format.js';
import { defaultApiCommandDeps, printGet, type ApiCommandDeps } from './api-command.js';
import { CANDLE_INTERVALS } from './market-data-chart.js';
import { INDICATORS } from './market-indicator.js';
import { countParser, enumParser, parseDateTime } from './options.js';

interface Options extends OutputOptions {
  interval: string;
  count?: number;
  before?: string;
}

export function createMarketIndicatorChartCommand(
  deps: ApiCommandDeps = defaultApiCommandDeps,
): Command {
  const command = new Command('market-indicator-chart')
    .description('Show the candles of an index or a KR bond yield')
    .argument('<symbol>', INDICATORS)
    .requiredOption('--interval <interval>', '1m (indices only) or 1d', enumParser(CANDLE_INTERVALS))
    .option('--count <n>', 'candles, 1-200 (server default 100)', countParser(200))
    .option('--before <time>', 'latest candle, or nextBefore of the previous page', parseDateTime);
  return addOutputOptions(command).action((symbol: string, options: Options) =>
    printGet(
      {
        path: `/api/v1/market-indicators/${encodeURIComponent(symbol)}/candles`,
        query: { interval: options.interval, count: options.count, before: options.before },
      },
      options,
      deps,
    ),
  );
}
