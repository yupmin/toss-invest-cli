import { Command } from 'commander';
import { addOutputOptions, type OutputOptions } from '../output/format.js';
import { defaultApiCommandDeps, printGet, type ApiCommandDeps } from './api-command.js';
import { enumParser, parseDate, parseDateTime } from './options.js';

const CURRENCIES = ['KRW', 'USD'] as const;

interface ExchangeRateOptions extends OutputOptions {
  base: string;
  quote: string;
  dateTime?: string;
}

export function createMarketInfoCommand(deps: ApiCommandDeps = defaultApiCommandDeps): Command {
  const exchangeRate = new Command('exchange-rate')
    .description('Show the KRW/USD exchange rate, now or at a past time')
    .requiredOption('--base <currency>', 'base currency, KRW or USD', enumParser(CURRENCIES))
    .requiredOption('--quote <currency>', 'quote currency, KRW or USD', enumParser(CURRENCIES))
    .option('--date-time <time>', 'rate at this time (e.g. 2026-09-01T09:30:00+09:00)', parseDateTime);
  addOutputOptions(exchangeRate).action((options: ExchangeRateOptions) =>
    printGet(
      {
        path: '/api/v1/exchange-rate',
        query: { baseCurrency: options.base, quoteCurrency: options.quote, dateTime: options.dateTime },
      },
      options,
      deps,
    ),
  );

  const calendar = (country: 'KR' | 'US', description: string) => {
    const command = new Command(`${country.toLowerCase()}-calendar`)
      .description(description)
      .option('--date <date>', 'day to show (default: today)', parseDate);
    return addOutputOptions(command).action((options: OutputOptions & { date?: string }) =>
      printGet({ path: `/api/v1/market-calendar/${country}`, query: { date: options.date } }, options, deps),
    );
  };

  return new Command('market-info')
    .description('Show exchange rates and market hours')
    .addCommand(exchangeRate)
    .addCommand(calendar('KR', 'Show whether KRX and NXT open on a day, and their sessions'))
    .addCommand(calendar('US', 'Show whether the US market opens on a day, and its sessions'));
}
