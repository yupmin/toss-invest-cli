import { Command } from 'commander';
import { addOutputOptions, type OutputOptions } from '../output/format.js';
import { defaultApiCommandDeps, printGet, type ApiCommandDeps } from './api-command.js';
import { enumParser } from './options.js';
import { MARKET_COUNTRIES } from './ranking.js';

const TYPES = ['TOP_GAINERS', 'MARKET_TRADING_AMOUNT'] as const;
const DURATIONS = ['1d', '1w', '1mo', '3mo', '6mo', '1y'] as const;

interface Options extends OutputOptions {
  type: string;
  marketCountry: string;
  duration: string;
}

export function createSectorRankingCommand(deps: ApiCommandDeps = defaultApiCommandDeps): Command {
  const command = new Command('sector-ranking')
    .description('Rank sectors by gain or trading amount')
    .requiredOption('--type <type>', TYPES.join(' or '), enumParser(TYPES))
    .requiredOption('--market-country <country>', 'KR or US', enumParser(MARKET_COUNTRIES))
    .requiredOption('--duration <duration>', DURATIONS.join(', '), enumParser(DURATIONS));
  return addOutputOptions(command).action((options: Options) =>
    printGet(
      {
        path: '/api/v1/sectors/rankings',
        query: { type: options.type, marketCountry: options.marketCountry, duration: options.duration },
      },
      options,
      deps,
    ),
  );
}
