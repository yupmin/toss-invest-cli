import { Argument, Command } from 'commander';
import { addOutputOptions, type OutputOptions } from '../output/format.js';
import { defaultApiCommandDeps, printGet, type ApiCommandDeps } from './api-command.js';
import { countParser, enumParser, parseDate } from './options.js';

export const INDICATORS = 'KOSPI, KOSDAQ or KR_BOND_2Y|3Y|5Y|10Y|20Y|30Y';
const INTERVALS = ['1d', '1w', '1mo', '1y'] as const;

interface InvestorTradingOptions extends OutputOptions {
  interval: string;
  count?: number;
  until?: string;
}

export function createMarketIndicatorCommand(deps: ApiCommandDeps = defaultApiCommandDeps): Command {
  const investorTrading = new Command('investor-trading')
    .description('Show trading amounts by investor type on KOSPI or KOSDAQ')
    .addArgument(new Argument('<symbol>', 'KOSPI or KOSDAQ').choices(['KOSPI', 'KOSDAQ']))
    .requiredOption('--interval <interval>', INTERVALS.join(', '), enumParser(INTERVALS))
    .option('--count <n>', 'periods, 1-100 (server default 10)', countParser(100))
    .option('--until <date>', 'last day, or nextUntil of the previous page (e.g. 2026-09-30)', parseDate);
  addOutputOptions(investorTrading).action((symbol: string, options: InvestorTradingOptions) =>
    printGet(
      {
        path: `/api/v1/market-indicators/${symbol}/investor-trading`,
        query: { interval: options.interval, count: options.count, until: options.until },
      },
      options,
      deps,
    ),
  );

  const prices = new Command('prices')
    .description('Show the current values of indices and KR bond yields')
    .requiredOption('--symbols <list>', `comma-separated, from ${INDICATORS}`);
  addOutputOptions(prices).action((options: OutputOptions & { symbols: string }) =>
    printGet({ path: '/api/v1/market-indicators/prices', query: { symbols: options.symbols } }, options, deps),
  );

  return new Command('market-indicator')
    .description('Show KR indices, bond yields and investor trading')
    .addCommand(investorTrading)
    .addCommand(prices);
}
