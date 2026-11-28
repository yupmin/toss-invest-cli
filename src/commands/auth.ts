import { Command } from 'commander';
import { createApiContext, type ApiContext } from '../auth/client.js';
import {
  isUsable,
  issueToken,
  purgeToken,
  readStoredToken,
  tokenFilePath,
} from '../auth/token.js';
import { maskSecret } from '../config/env.js';
import { ensureStateDir } from '../config/state-dir.js';

export interface AuthDeps {
  context: () => ApiContext;
  /** The state dir alone, for commands that need no credentials. */
  stateDir: () => string;
}

const defaultDeps: AuthDeps = {
  context: () => createApiContext(process.cwd()),
  stateDir: () => ensureStateDir(process.cwd()),
};

export function createAuthCommand(deps: AuthDeps = defaultDeps): Command {
  const auth = new Command('auth').description('Manage the Toss Invest API access token');

  auth
    .command('issue-token')
    .description('Issue an access token and save it to .state-dir/token.json')
    .option('-f, --force', 'reissue even when a valid token exists (revokes it)')
    .action(async (options: { force?: boolean }) => {
      const ctx = deps.context();
      const stored = readStoredToken(ctx.stateDir);
      if (
        options.force !== true &&
        stored?.clientId === ctx.credentials.clientId &&
        isUsable(stored, ctx.now())
      ) {
        console.warn(
          `Warning: a valid token already exists (expires at ${stored.expiresAt}). Use --force to reissue.`,
        );
        return;
      }
      const token = await issueToken(ctx.credentials, ctx);
      console.log(`Token saved to ${tokenFilePath(ctx.stateDir)}`);
      console.log(`Expires at ${token.expiresAt}`);
      console.log(`Token: ${maskSecret(token.accessToken)}`);
    });

  auth
    .command('purge-token')
    .description('Delete the saved token in .state-dir/token.json')
    .action(() => {
      const stateDir = deps.stateDir();
      if (purgeToken(stateDir)) {
        console.log(`Token deleted: ${tokenFilePath(stateDir)}`);
      } else {
        console.warn('Warning: no saved token to delete');
      }
    });

  return auth;
}
