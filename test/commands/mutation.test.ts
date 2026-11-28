import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const confirm = vi.hoisted(() => vi.fn());
vi.mock('@inquirer/prompts', () => ({ confirm }));

const { defaultMutationDeps } = await import('../../src/commands/mutation.js');

let wasTTY: typeof process.stdin.isTTY;

beforeEach(() => {
  wasTTY = process.stdin.isTTY;
});

afterEach(() => {
  process.stdin.isTTY = wasTTY;
});

describe('default confirmation', () => {
  it('refuses to ask without a terminal on stdin', async () => {
    process.stdin.isTTY = false;

    await expect(defaultMutationDeps.confirm('Send?')).rejects.toThrow(
      'Cannot ask for confirmation without a terminal. Pass --yes.',
    );
    expect(confirm).not.toHaveBeenCalled();
  });

  it('asks on a terminal with no as the default answer', async () => {
    process.stdin.isTTY = true;
    confirm.mockResolvedValue(false);

    await expect(defaultMutationDeps.confirm('Send?')).resolves.toBe(false);
    expect(confirm).toHaveBeenCalledWith({ message: 'Send?', default: false });
  });
});
