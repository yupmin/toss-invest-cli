#!/usr/bin/env node
import { Command } from 'commander';
import pkg from '../package.json' with { type: 'json' };
import { createAccountCommand } from './commands/account.js';
import { createAssetCommand } from './commands/asset.js';
import { createAuthCommand } from './commands/auth.js';
import { createCheckVersionCommand } from './commands/check-version.js';
import { createConditionalOrderCommand } from './commands/conditional-order.js';
import { createConditionalOrderHistoryCommand } from './commands/conditional-order-history.js';
import { createConfigCommand } from './commands/config.js';
import { createHelloCommand } from './commands/hello.js';
import { createOrderCommand } from './commands/order.js';
import { createOrderHistoryCommand } from './commands/order-history.js';
import { createOrderInfoCommand } from './commands/order-info.js';
import { createTransactionCommand } from './commands/transaction.js';
import { ensureStateDir } from './config/state-dir.js';
import { formatError } from './http/errors.js';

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
program.addCommand(createOrderCommand());
program.addCommand(createOrderHistoryCommand());
program.addCommand(createOrderInfoCommand());
program.addCommand(createConditionalOrderCommand());
program.addCommand(createConditionalOrderHistoryCommand());

try {
  await program.parseAsync();
} catch (error) {
  console.error(formatError(error));
  process.exitCode = 1;
}
