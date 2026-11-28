import { describe, expect, it, vi } from 'vitest';
import { createHelloCommand } from '../../src/commands/hello.js';

async function run(args: string[]): Promise<string[]> {
  const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
  await createHelloCommand().exitOverride().parseAsync(args, { from: 'user' });
  return log.mock.calls.map((call) => String(call[0]));
}

describe('hello command', () => {
  it('greets the world by default', async () => {
    expect(await run([])).toEqual(['Hello, world!']);
  });

  it('greets the given name', async () => {
    expect(await run(['toss'])).toEqual(['Hello, toss!']);
  });

  it('uppercases the output with --upper', async () => {
    expect(await run(['toss', '--upper'])).toEqual(['HELLO, TOSS!']);
  });

  it('rejects unknown options', async () => {
    const command = createHelloCommand()
      .exitOverride()
      .configureOutput({ writeErr: () => undefined });
    await expect(
      command.parseAsync(['--nope'], { from: 'user' }),
    ).rejects.toMatchObject({ code: 'commander.unknownOption' });
  });
});
