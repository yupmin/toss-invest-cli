#!/usr/bin/env node
import { Command } from 'commander';
import pkg from '../package.json' with { type: 'json' };
import { createAuthCommand } from './commands/auth.js';
import { createCheckVersionCommand } from './commands/check-version.js';
import { createConfigCommand } from './commands/config.js';
import { createHelloCommand } from './commands/hello.js';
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

try {
  await program.parseAsync();
} catch (error) {
  console.error(formatError(error));
  process.exitCode = 1;
}
