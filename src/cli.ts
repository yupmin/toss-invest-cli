#!/usr/bin/env node
import { Command } from 'commander';
import pkg from '../package.json' with { type: 'json' };
import { createAccountCommand } from './commands/account.js';
import { createAssetCommand } from './commands/asset.js';
import { createAuthCommand } from './commands/auth.js';
import { createBookmarkCommand } from './commands/bookmark.js';
import { createCheckVersionCommand } from './commands/check-version.js';
import { createConditionalOrderCommand } from './commands/conditional-order.js';
import { createConditionalOrderHistoryCommand } from './commands/conditional-order-history.js';
import { createConfigCommand } from './commands/config.js';
import { createHelloCommand } from './commands/hello.js';
import { createOrderCommand } from './commands/order.js';
import { createOrderHistoryCommand } from './commands/order-history.js';
import { createOrderInfoCommand } from './commands/order-info.js';
import { createStockCommand } from './commands/stock.js';
import { createStockAllCommand } from './commands/stock-all.js';
import { createStockTradingTrendCommand } from './commands/stock-trading-trend.js';
import { createMarketInfoCommand } from './commands/market-info.js';
import { createMarketDataCommand } from './commands/market-data.js';
import { createMarketDataChartCommand } from './commands/market-data-chart.js';
import { createRankingCommand } from './commands/ranking.js';
import { createMarketIndicatorCommand } from './commands/market-indicator.js';
import { createMarketIndicatorChartCommand } from './commands/market-indicator-chart.js';
import { createSectorCommand } from './commands/sector.js';
import { createSectorRankingCommand } from './commands/sector-ranking.js';
import { createTransactionCommand } from './commands/transaction.js';
import { ensureStateDir } from './config/state-dir.js';
import { formatError } from './http/errors.js';

// Node 22 prints an ExperimentalWarning when `node:sqlite` loads, which would mix into command output.
const emitWarning = Reflect.get(process, 'emitWarning') as (...args: unknown[]) => void;
Reflect.set(process, 'emitWarning', (warning: unknown, ...rest: unknown[]) => {
  if (rest[0] === 'ExperimentalWarning' && String(warning).includes('SQLite')) {
    return;
  }
  Reflect.apply(emitWarning, process, [warning, ...rest]);
});

const program = new Command();

program
  .name(pkg.name)
  .description(pkg.description)
  .version(pkg.version)
  .hook('preAction', () => {
    ensureStateDir(process.cwd());
  });

program.addCommand(createHelloCommand());
program.addCommand(createConfigCommand());
program.addCommand(createAuthCommand());
program.addCommand(createCheckVersionCommand());
program.addCommand(createAccountCommand());
program.addCommand(createAssetCommand());
program.addCommand(createTransactionCommand());
program.addCommand(createStockCommand());
program.addCommand(createStockAllCommand());
program.addCommand(createStockTradingTrendCommand());
program.addCommand(createMarketInfoCommand());
program.addCommand(createMarketDataCommand());
program.addCommand(createMarketDataChartCommand());
program.addCommand(createRankingCommand());
program.addCommand(createMarketIndicatorCommand());
program.addCommand(createMarketIndicatorChartCommand());
program.addCommand(createSectorCommand());
program.addCommand(createSectorRankingCommand());
program.addCommand(createOrderCommand());
program.addCommand(createOrderHistoryCommand());
program.addCommand(createOrderInfoCommand());
program.addCommand(createConditionalOrderCommand());
program.addCommand(createConditionalOrderHistoryCommand());
program.addCommand(createBookmarkCommand());

try {
  await program.parseAsync();
} catch (error) {
  console.error(formatError(error));
  process.exitCode = 1;
}
