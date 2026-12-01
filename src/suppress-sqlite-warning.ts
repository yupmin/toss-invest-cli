import process from 'node:process';

const emit = process.emit.bind(process);
process.emit = ((event: string | symbol, ...args: unknown[]) => {
  if (
    event === 'warning' &&
    typeof args[0] === 'object' &&
    args[0] !== null &&
    (args[0] as NodeJS.ErrnoException).name === 'ExperimentalWarning' &&
    (args[0] as Error).message.includes('SQLite')
  ) {
    return true;
  }
  return Reflect.apply(emit, process, [event, ...args]);
}) as typeof process.emit;