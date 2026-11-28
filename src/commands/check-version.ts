import { Command } from 'commander';
import type { SendDeps } from '../http/send.js';
import { fetchLiveSpec, LOCAL_SPEC_FILE, readLocalSpec } from '../spec.js';

export interface CheckVersionDeps {
  specFile: string;
  http?: Partial<SendDeps>;
}

export function createCheckVersionCommand(
  deps: CheckVersionDeps = { specFile: LOCAL_SPEC_FILE },
): Command {
  return new Command('check-version')
    .description('Compare spec/openapi.json with the live API version')
    .action(async () => {
      const local = readLocalSpec(deps.specFile).info.version;
      const live = (await fetchLiveSpec(deps.http)).info.version;
      if (local === live) {
        console.log(`Spec is up to date (version ${local})`);
        return;
      }
      console.log(`Spec version differs: local ${local}, live ${live}`);
      console.log('Run `npm run spec:update` to refresh spec/openapi.json.');
      process.exitCode = 1;
    });
}
