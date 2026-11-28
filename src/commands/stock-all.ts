import { Command } from 'commander';
import { addOutputOptions, type OutputOptions } from '../output/format.js';
import { defaultApiCommandDeps, printGet, type ApiCommandDeps } from './api-command.js';
import { enumParser } from './options.js';

const MARKETS = ['KOSPI', 'KOSDAQ', 'NYSE', 'NASDAQ', 'AMEX', 'KR_ETC', 'US_ETC'] as const;
const STATUSES = ['SCHEDULED', 'ACTIVE', 'DELISTED'] as const;
const SECURITY_TYPES = [
  'STOCK',
  'FOREIGN_STOCK',
  'DEPOSITARY_RECEIPT',
  'INFRASTRUCTURE_FUND',
  'REIT',
  'ETF',
  'FOREIGN_ETF',
  'ETN',
  'STOCK_WARRANTS',
] as const;

interface Options extends OutputOptions {
  market: string;
  status?: string;
  securityType?: string;
  commonShare?: boolean;
}

export function createStockAllCommand(deps: ApiCommandDeps = defaultApiCommandDeps): Command {
  const command = new Command('stock-all')
    .description('List every symbol of a market')
    .requiredOption('--market <market>', MARKETS.join(', '), enumParser(MARKETS))
    .option('--status <status>', `${STATUSES.join(', ')} (server default ACTIVE)`, enumParser(STATUSES))
    .option('--security-type <type>', SECURITY_TYPES.join(', '), enumParser(SECURITY_TYPES))
    .option('--common-share', 'only common shares')
    .option('--no-common-share', 'only preferred shares');
  return addOutputOptions(command).action((options: Options) =>
    printGet(
      '/api/v1/stocks/all',
      {
        market: options.market,
        status: options.status,
        securityType: options.securityType,
        commonShare: options.commonShare === undefined ? undefined : String(options.commonShare),
      },
      options,
      deps,
    ),
  );
}
