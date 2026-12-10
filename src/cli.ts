#!/usr/bin/env node
import { buildCliProgram } from './cli-program.js';
import { ensureStateDir } from './config/state-dir.js';
import { formatError } from './http/errors.js';

const program = buildCliProgram();

program.hook('preAction', () => {
  ensureStateDir(process.cwd());
});

try {
  await program.parseAsync();
} catch (error) {
  console.error(formatError(error));
  process.exitCode = 1;
}