import { afterEach, describe, expect, it, vi } from 'vitest';

const createConnection = vi.fn();

vi.mock('mariadb', () => ({ createConnection }));

describe('openMysqlRepository', () => {
  afterEach(() => {
    createConnection.mockReset();
  });

  it('probes a plain-text connection when the server has no TLS', async () => {
    const conn = { end: vi.fn().mockResolvedValue(undefined) };
    createConnection
      .mockRejectedValueOnce({ code: 'ER_SERVER_SSL_DISABLED', sqlMessage: 'SSL is disabled' })
      .mockResolvedValueOnce(conn);

    const { openMysqlRepository } = await import('../../src/bookmark/mysql-repository.js');
    const repository = await openMysqlRepository({
      kind: 'mysql',
      host: 'db.local',
      user: 'me',
      password: 'pw',
      database: 'stocks',
    });
    await repository.close();

    expect(createConnection).toHaveBeenCalledTimes(2);
    expect(createConnection.mock.calls[0]?.[0]).toMatchObject({
      ssl: { rejectUnauthorized: false },
      timezone: 'Z',
    });
    expect(createConnection.mock.calls[1]?.[0]).toMatchObject({
      allowPublicKeyRetrieval: true,
      timezone: 'Z',
    });
    expect(createConnection.mock.calls[1]?.[0]).not.toHaveProperty('ssl');
  });
});