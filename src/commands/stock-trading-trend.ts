import { Command } from 'commander';
import { addOutputOptions, type OutputOptions } from '../output/format.js';
import { defaultApiCommandDeps, printGet, type ApiCommandDeps } from './api-command.js';
import { countParser, parseDate } from './options.js';

const TRENDS = {
  'credit-trades': 'Show daily margin trading of a KR symbol',
  'investor-trading': 'Show daily trading by investor type of a KR symbol',
  'program-trades': 'Show daily program trading of a KR symbol',
  'securities-lending': 'Show daily securities lending of a KR symbol',
  'short-selling': 'Show daily short selling of a KR symbol',
} as const;

interface Options extends OutputOptions {
  count?: number;
  until?: string;
}

export function createStockTradingTrendCommand(
  deps: ApiCommandDeps = defaultApiCommandDeps,
): Command {
  const group = new Command('stock-trading-trend').description(
    'Show supply and demand trends of a KR symbol',
  );
  for (const [name, description] of Object.entries(TRENDS)) {
    const trend = new Command(name)
      .description(description)
      .argument('<symbol>', 'KR symbol (e.g. 005930)')
      .option('--count <n>', 'days, 1-100 (server default 10)', countParser(100))
      .option('--until <date>', 'last day, or nextUntil of the previous page (e.g. 2026-09-30)', parseDate);
    group.addCommand(
      addOutputOptions(trend).action((symbol: string, options: Options) =>
        printGet(
          {
            path: `/api/v1/stocks/${encodeURIComponent(symbol)}/${name}`,
            query: { count: options.count, until: options.until },
          },
          options,
          deps,
        ),
      ),
    );
  }
  return group;
}
