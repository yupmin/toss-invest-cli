import { Command } from 'commander';
import { addOutputOptions, type OutputOptions } from '../output/format.js';
import { defaultApiCommandDeps, printGet, type ApiCommandDeps } from './api-command.js';
import { countParser, enumParser } from './options.js';

const TYPES = [
  'MARKET_TRADING_AMOUNT',
  'MARKET_TRADING_VOLUME',
  'TOP_GAINERS',
  'TOP_LOSERS',
  'TOSS_SECURITIES_TRADING_AMOUNT',
  'TOSS_SECURITIES_TRADING_VOLUME',
] as const;
export const MARKET_COUNTRIES = ['KR', 'US'] as const;
const DURATIONS = ['realtime', '1d', '1w', '1mo', '3mo', '6mo', '1y'] as const;

interface StocksOptions extends OutputOptions {
  type: string;
  marketCountry: string;
  duration: string;
  excludeInvestmentCaution?: boolean;
  count?: number;
}

export function createRankingCommand(deps: ApiCommandDeps = defaultApiCommandDeps): Command {
  const stocks = new Command('stocks')
    .description('Rank KR or US stocks by trading, gain or loss')
    .requiredOption('--type <type>', TYPES.join(', '), enumParser(TYPES))
    .requiredOption('--market-country <country>', 'KR or US', enumParser(MARKET_COUNTRIES))
    .requiredOption('--duration <duration>', DURATIONS.join(', '), enumParser(DURATIONS))
    .option('--exclude-investment-caution', 'leave out stocks under an investment caution')
    .option('--count <n>', 'stocks, 1-100 (server default 100)', countParser(100));
  addOutputOptions(stocks).action((options: StocksOptions) =>
    printGet(
      {
        path: '/api/v1/rankings',
        query: {
          type: options.type,
          marketCountry: options.marketCountry,
          duration: options.duration,
          excludeInvestmentCaution: options.excludeInvestmentCaution,
          count: options.count,
        },
      },
      options,
      deps,
    ),
  );

  const investorTrading = new Command('investor-trading')
    .description('Rank KR stocks by net buying and selling of each investor type')
    .option('--count <n>', 'stocks, 1-100 (server default 100)', countParser(100));
  addOutputOptions(investorTrading).action((options: OutputOptions & { count?: number }) =>
    printGet({ path: '/api/v1/rankings/investor-trading', query: { count: options.count } }, options, deps),
  );

  return new Command('ranking')
    .description('Rank stocks')
    .addCommand(stocks)
    .addCommand(investorTrading);
}
