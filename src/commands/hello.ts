import { Command } from 'commander';

interface HelloOptions {
  upper: boolean;
}

export function createHelloCommand(): Command {
  return new Command('hello')
    .description('Print a greeting (sample command)')
    .argument('[name]', 'name to greet', 'world')
    .option('-u, --upper', 'uppercase the output', false)
    .action((name: string, options: HelloOptions) => {
      const message = `Hello, ${name}!`;
      console.log(options.upper ? message.toUpperCase() : message);
    });
}
