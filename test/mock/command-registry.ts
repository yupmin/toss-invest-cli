import type { Command } from 'commander';
import { buildCliProgram } from '../../src/cli-program.js';

export interface CommandPath {
  /** argv segments after the binary name, e.g. `['market-data', 'prices']`. */
  segments: string[];
}

function hasAction(command: Command): boolean {
  return typeof (command as Command & { _actionHandler?: unknown })._actionHandler === 'function';
}

function listRegisteredPaths(command: Command, prefix: string[]): CommandPath[] {
  const children = command.commands;
  let paths: CommandPath[] = hasAction(command) ? [{ segments: prefix }] : [];
  if (children.length === 0 && paths.length === 0) {
    paths = [{ segments: prefix }];
  }
  for (const child of children) {
    const name = child.name();
    if (name === '') {
      paths = paths.concat(listRegisteredPaths(child, prefix));
    } else {
      paths = paths.concat(listRegisteredPaths(child, [...prefix, name]));
    }
  }
  return paths;
}

/** Every runnable command registered on the CLI (including parents that have both an action and subcommands). */
export function listRegisteredCommandPaths(): CommandPath[] {
  const program = buildCliProgram();
  return program.commands.flatMap((top) => listRegisteredPaths(top, [top.name()]));
}

export function pathKey(segments: string[]): string {
  return segments.join(' ');
}