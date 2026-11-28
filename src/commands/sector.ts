import { Command } from 'commander';
import { addOutputOptions, type OutputOptions } from '../output/format.js';
import { defaultApiCommandDeps, printGet, type ApiCommandDeps } from './api-command.js';
import { enumParser } from './options.js';
import { MARKET_COUNTRIES } from './ranking.js';

type CountryOptions = OutputOptions & { marketCountry: string };

export function createSectorCommand(deps: ApiCommandDeps = defaultApiCommandDeps): Command {
  const list = new Command('list').description('List the sectors with their sectorId and depth');
  addOutputOptions(list).action((options: OutputOptions) => printGet({ path: '/api/v1/sectors' }, options, deps));

  const ofSector = (name: string, suffix: string, description: string) => {
    const command = new Command(name)
      .description(description)
      .argument('<sectorId>', 'sectorId from `sector list`')
      .requiredOption('--market-country <country>', 'KR or US', enumParser(MARKET_COUNTRIES));
    return addOutputOptions(command).action((sectorId: string, options: CountryOptions) =>
      printGet(
        {
          path: `/api/v1/sectors/${encodeURIComponent(sectorId)}${suffix}`,
          query: { marketCountry: options.marketCountry },
        },
        options,
        deps,
      ),
    );
  };

  return new Command('sector')
    .description('Look up sectors and their stocks and ETFs')
    .addCommand(list)
    .addCommand(ofSector('get', '', 'Show one sector'))
    .addCommand(ofSector('etfs', '/etfs', 'List the ETFs related to a sector'))
    .addCommand(ofSector('stocks', '/stocks', 'List the stocks in a sector'));
}
