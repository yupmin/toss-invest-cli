import { Command } from 'commander';
import pkg from '../package.json' with { type: 'json' };
import { createAccountCommand } from './commands/account.js';
import { createBrokerageCommand } from './commands/brokerage.js';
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
import { createSkillCommand } from './commands/skill.js';
import { createTransactionCommand } from './commands/transaction.js';

/** Commander tree for `toss-invest-cli`, without parsing argv. */
export function buildCliProgram(): Command {
  const program = new Command();
  program.name(pkg.name).description(pkg.description).version(pkg.version);

  program.addCommand(createHelloCommand());
  program.addCommand(createConfigCommand());
  program.addCommand(createAuthCommand());
  program.addCommand(createCheckVersionCommand());
  program.addCommand(createBrokerageCommand());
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
  program.addCommand(createSkillCommand());

  return program;
}