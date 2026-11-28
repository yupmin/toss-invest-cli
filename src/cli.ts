#!/usr/bin/env node
import { Command } from 'commander';
import pkg from '../package.json' with { type: 'json' };
import { createHelloCommand } from './commands/hello.js';

const program = new Command();

program
  .name(pkg.name)
  .description(pkg.description)
  .version(pkg.version);

program.addCommand(createHelloCommand());

await program.parseAsync();
