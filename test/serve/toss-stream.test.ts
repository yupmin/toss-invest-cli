import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PriceEvent } from '../../src/serve/domain.js';
import { TossTradeStream, type SocketLike } from '../../src/serve/toss-stream.js';
import { silentLog } from './support.js';

class FakeSocket implements SocketLike {
  sent: string[] = [];
  closed = false;
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;
  constructor(readonly token: string) {}
  send(data: string) { this.sent.push(data); }
  close() { this.closed = true; }
  receive(frame: unknown) { this.onmessage?.({ data: JSON.stringify(frame) }); }
  drop() { this.onclose?.(); }
}

const DECLARATION = '[{"type":"trade:us","codes":["NVDA"]},{"type":"trade:kr","codes":["005930"]}]';
const ACK = { type: 'subscriptions', subscribed: ['trade:us:NVDA', 'trade:kr:005930'], rejected: [] };

function setup() {
  const sockets: FakeSocket[] = [];
  const tokenRequests: boolean[] = [];
  const trades: PriceEvent[] = [];
  const acks: boolean[] = [];
  const stream = new TossTradeStream(
    {
      openSocket: (_url, token) => {
        const socket = new FakeSocket(token);
        sockets.push(socket);
        return socket;
      },
      getToken: (forceNew) => {
        tokenRequests.push(forceNew);
        const now = Date.now();
        return Promise.resolve({ accessToken: `t${String(tokenRequests.length)}`, issuedAt: now, expiresAt: now + 86_400_000 });
      },
      log: silentLog,
      now: () => Date.now(),
      random: () => 0,
      heartbeatMs: 60_000,
    },
    [{ market: 'US', symbol: 'NVDA' }, { market: 'KR', symbol: '005930' }],
    { onTrade: (event) => trades.push(event), onSubscribed: (fresh) => { acks.push(fresh); } },
  );
  void stream.run();
  return { stream, sockets, tokenRequests, trades, subscribed: () => acks.length, acks };
}

async function opened(sockets: FakeSocket[], index: number): Promise<FakeSocket> {
  await vi.advanceTimersByTimeAsync(0);
  const socket = sockets[index];
  if (socket === undefined) {
    throw new Error(`socket ${String(index)} not opened`);
  }
  socket.onopen?.();
  return socket;
}

describe('TossTradeStream', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('declares the subscription on open and turns trade frames into price events', async () => {
    const { sockets, trades, subscribed, stream } = setup();
    const socket = await opened(sockets, 0);
    expect(socket.token).toBe('t1');
    expect(socket.sent).toEqual([DECLARATION]);
    socket.receive(ACK);
    socket.receive({
      type: 'message',
      topic: 'trade:us:NVDA',
      data: { price: '185.25', volume: '8', timestamp: '2026-11-27T23:30:00.000+09:00', currency: 'USD' },
    });
    expect(subscribed()).toBe(1);
    expect(trades).toEqual([
      { market: 'US', symbol: 'NVDA', currency: 'USD', price: 185.25, volume: 8, timestamp: Date.parse('2026-11-27T14:30:00Z') },
    ]);
    stream.stop();
  });

  it('sends PING every heartbeat and reconnects when the server goes silent', async () => {
    const { sockets, stream } = setup();
    const socket = await opened(sockets, 0);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(socket.sent.at(-1)).toBe('PING');
    socket.receive({ type: 'pong' });
    await vi.advanceTimersByTimeAsync(180_000);
    expect(socket.closed).toBe(true);
    await vi.advanceTimersByTimeAsync(1000);
    expect(sockets).toHaveLength(2);
    stream.stop();
  });

  it('closes the old socket, backs off and declares again after a disconnect', async () => {
    const { sockets, subscribed, stream } = setup();
    (await opened(sockets, 0)).receive(ACK);
    sockets[0]?.drop();
    expect(sockets[0]?.closed).toBe(true);
    await vi.advanceTimersByTimeAsync(999);
    expect(sockets).toHaveLength(1);
    const second = await opened(sockets, 1).catch(() => undefined);
    expect(second).toBeUndefined();
    await vi.advanceTimersByTimeAsync(1);
    const socket = await opened(sockets, 1);
    expect(socket.sent).toEqual([DECLARATION]);
    socket.receive(ACK);
    expect(subscribed()).toBe(2);
    stream.stop();
  });

  it('reconnects at once with a new token after auth-revoked', async () => {
    const { sockets, tokenRequests, stream } = setup();
    const socket = await opened(sockets, 0);
    socket.receive({ type: 'error', error: { code: 'auth-revoked', message: 'token is no longer valid' } });
    expect(socket.closed).toBe(true);
    await opened(sockets, 1);
    expect(tokenRequests).toEqual([false, true]);
    stream.stop();
  });

  it('reconnects when the first declaration fails as a whole', async () => {
    const { sockets, stream } = setup();
    const socket = await opened(sockets, 0);
    socket.receive({ type: 'error', error: { code: 'internal-error', message: 'try again' } });
    expect(socket.closed).toBe(true);
    await vi.advanceTimersByTimeAsync(1000);
    expect((await opened(sockets, 1)).sent).toEqual([DECLARATION]);
    stream.stop();
  });

  it('keeps the connection when a later declaration fails, since the old subscriptions stay', async () => {
    const { sockets, stream } = setup();
    const socket = await opened(sockets, 0);
    socket.receive(ACK);
    socket.receive({ type: 'error', error: { code: 'internal-error', message: 'try again' } });
    expect(socket.closed).toBe(false);
    stream.stop();
  });

  it('schedules nothing when stopped while a token request fails', async () => {
    let reject: (error: Error) => void = () => undefined;
    const stream = new TossTradeStream(
      {
        openSocket: () => { throw new Error('not reached'); },
        getToken: () => new Promise((_resolve, fail) => { reject = fail; }),
        log: silentLog,
        now: () => Date.now(),
        random: () => 0,
        heartbeatMs: 60_000,
      },
      [{ market: 'US', symbol: 'NVDA' }],
      { onTrade: () => undefined, onSubscribed: () => undefined },
    );
    void stream.run();
    stream.stop();
    reject(new Error('network down'));
    await vi.advanceTimersByTimeAsync(0);
    expect(stream.state).toBe('stopped');
    expect(vi.getTimerCount()).toBe(0);
  });

  it('declares changed symbols on the open socket and on every later one', async () => {
    const { sockets, stream, acks } = setup();
    stream.setSymbols([{ market: 'US', symbol: 'AAPL' }]); // before open: only remembered
    const first = await opened(sockets, 0);
    const aapl = '[{"type":"trade:us","codes":["AAPL"]}]';
    expect(first.sent).toEqual([aapl]);
    stream.setSymbols([{ market: 'US', symbol: 'AAPL' }, { market: 'KR', symbol: '005930' }]);
    const both = '[{"type":"trade:us","codes":["AAPL"]},{"type":"trade:kr","codes":["005930"]}]';
    expect(first.sent).toEqual([aapl, both]);
    first.receive(ACK);
    first.receive(ACK);
    stream.setSymbols([]); // nothing left: keeps the last declaration
    expect(first.sent).toHaveLength(2);
    first.drop();
    await vi.advanceTimersByTimeAsync(2000);
    const second = await opened(sockets, 1);
    expect(second.sent).toEqual([both]);
    second.receive(ACK);
    // Only the first ack on a connection follows a gap that needs a resync.
    expect(acks).toEqual([true, false, true]);
    stream.stop();
  });

  it('stops cleanly', async () => {
    const { sockets, stream } = setup();
    const socket = await opened(sockets, 0);
    stream.stop();
    expect(socket.closed).toBe(true);
    expect(stream.state).toBe('stopped');
    await vi.advanceTimersByTimeAsync(120_000);
    expect(sockets).toHaveLength(1);
  });
});
