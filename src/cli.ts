#!/usr/bin/env node
import { Command } from 'commander';
import pkg from '../package.json' with { type: 'json' };
import { createConfigCommand } from './commands/config.js';
import { createHelloCommand } from './commands/hello.js';
import { ensureStateDir } from './config/state-dir.js';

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

await program.parseAsync();
