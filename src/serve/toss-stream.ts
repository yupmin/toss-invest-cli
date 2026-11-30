import type { Market, PriceEvent } from './domain.js';
import type { Logger } from './log.js';

const WS_URL = 'wss://openapi-ws.tossinvest.com/ws/v1';

const MAX_BACKOFF_MS = 60_000;
/** Reconnect with a new token this long before the current one expires. The server closes on expiry. */
const TOKEN_RENEW_BEFORE_MS = 5 * 60_000;
const RATE_LIMIT_WAIT_MS = 1000;

/** The part of the WHATWG WebSocket the stream uses. */
export interface SocketLike {
  send: (data: string) => void;
  close: () => void;
  onopen: (() => void) | null;
  onmessage: ((event: { data: unknown }) => void) | null;
  onclose: (() => void) | null;
  onerror: (() => void) | null;
}

export interface StreamToken {
  accessToken: string;
  issuedAt: number;
  expiresAt: number;
}

export interface StreamDeps {
  openSocket: (url: string, accessToken: string) => SocketLike;
  /** The saved token, or a new one when `forceNew` or the saved one is unusable. */
  getToken: (forceNew: boolean) => Promise<StreamToken>;
  log: Logger;
  now: () => number;
  random: () => number;
  heartbeatMs: number;
}

export interface StreamHandlers {
  onTrade: (event: PriceEvent) => void;
  /**
   * After each subscription ack. `fresh` is true for the first ack on a new
   * connection, after which trades may have been missed and state needs a resync.
   * A later ack answers `setSymbols` on the same connection, with no gap.
   */
  onSubscribed: (fresh: boolean) => void;
}

type StreamStatus = 'idle' | 'connecting' | 'subscribed' | 'stopped';

function declaration(symbols: { market: Market; symbol: string }[]): string {
  const codes = (market: Market) => symbols.filter((s) => s.market === market).map((s) => s.symbol);
  const entries = [
    { type: 'trade:us', codes: codes('US') },
    { type: 'trade:kr', codes: codes('KR') },
  ].filter((entry) => entry.codes.length > 0);
  return JSON.stringify(entries);
}

/** Parses a `trade:{us|kr}:{symbol}` frame. `undefined` when the frame is not a valid trade. */
function parseTrade(frame: Record<string, unknown>): PriceEvent | undefined {
  const match = typeof frame.topic === 'string' ? /^trade:(us|kr):(.+)$/.exec(frame.topic) : null;
  const data = frame.data;
  if (match === null || typeof data !== 'object' || data === null) {
    return undefined;
  }
  const { price, volume, timestamp, currency } = data as Record<string, unknown>;
  if (typeof price !== 'string' || typeof timestamp !== 'string') {
    return undefined;
  }
  const volumeNumber = typeof volume === 'string' ? Number(volume) : undefined;
  return {
    market: match[1] === 'us' ? 'US' : 'KR',
    symbol: match[2] ?? '',
    currency: typeof currency === 'string' ? currency : '',
    price: Number(price),
    volume: volumeNumber !== undefined && Number.isFinite(volumeNumber) ? volumeNumber : undefined,
    timestamp: Date.parse(timestamp),
  };
}

/**
 * One Toss WebSocket connection subscribed to the trades of `symbols`.
 * Sends `PING` every heartbeat, closes a connection that went silent, and
 * reconnects with exponential backoff and jitter, declaring the subscription again.
 */
export class TossTradeStream {
  private status: StreamStatus = 'idle';
  private attempt = 0;
  private forceNewToken = false;
  private immediate = false;
  private socket: SocketLike | undefined;
  /** The current socket once it is open, so a declaration can be sent on it. */
  private live: SocketLike | undefined;
  private timers: NodeJS.Timeout[] = [];
  private lastReceivedAt = 0;
  private stopped = false;
  private done: (() => void) | undefined;

  constructor(
    private readonly deps: StreamDeps,
    private symbols: { market: Market; symbol: string }[],
    private readonly handlers: StreamHandlers,
  ) {}

  get state(): StreamStatus {
    return this.status;
  }

  /** Resolves after `stop()`. */
  run(): Promise<void> {
    return new Promise((resolve) => {
      this.done = resolve;
      void this.connect();
    });
  }

  /**
   * Declares `symbols` on the open connection, or on the next one. An empty
   * list keeps the last declaration: the monitor drops trades it no longer tracks.
   */
  setSymbols(symbols: { market: Market; symbol: string }[]): void {
    if (symbols.length === 0) {
      return;
    }
    this.symbols = symbols;
    this.live?.send(declaration(symbols));
  }

  stop(): void {
    this.stopped = true;
    this.status = 'stopped';
    this.teardown();
    this.done?.();
  }

  private async connect(): Promise<void> {
    if (this.stopped) {
      return;
    }
    this.status = 'connecting';
    let token: StreamToken;
    try {
      token = await this.deps.getToken(this.forceNewToken);
      this.forceNewToken = false;
    } catch (error) {
      this.deps.log.error('token request failed', { error: String(error) });
      this.scheduleReconnect();
      return;
    }
    this.open(token);
  }

  private open(token: StreamToken): void {
    if (this.stopped) {
      return;
    }
    let opened = false;
    const socket = this.deps.openSocket(WS_URL, token.accessToken);
    this.socket = socket;
    socket.onopen = () => {
      opened = true;
      this.live = socket;
      this.lastReceivedAt = this.deps.now();
      this.deps.log.info('websocket connected');
      socket.send(declaration(this.symbols));
      this.timers.push(setInterval(() => { this.heartbeat(socket); }, this.deps.heartbeatMs));
      const renewIn = Math.max(token.expiresAt - TOKEN_RENEW_BEFORE_MS - this.deps.now(), 10_000);
      this.timers.push(setTimeout(() => {
        this.deps.log.info('token expires soon, reconnecting with a new token');
        this.forceNewToken = true;
        this.immediate = true;
        this.closed(socket);
      }, renewIn));
    };
    socket.onmessage = (event) => { this.receive(socket, event.data); };
    socket.onerror = () => { this.deps.log.warn('websocket error'); };
    socket.onclose = () => {
      // A handshake rejected with 401 looks like any failed connect. A token
      // older than a minute may have been revoked, so the next attempt issues one.
      if (!opened && this.deps.now() - token.issuedAt > 60_000) {
        this.forceNewToken = true;
      }
      this.closed(socket);
    };
  }

  private heartbeat(socket: SocketLike): void {
    if (this.deps.now() - this.lastReceivedAt > 2 * this.deps.heartbeatMs + 5000) {
      this.deps.log.warn('no frame or pong received, reconnecting');
      this.closed(socket);
      return;
    }
    socket.send('PING');
  }

  private receive(socket: SocketLike, data: unknown): void {
    this.lastReceivedAt = this.deps.now();
    let frame: Record<string, unknown>;
    try {
      const parsed: unknown = JSON.parse(String(data));
      if (typeof parsed !== 'object' || parsed === null) {
        return;
      }
      frame = parsed as Record<string, unknown>;
    } catch {
      this.deps.log.warn('non-JSON frame dropped');
      return;
    }

    switch (frame.type) {
      case 'message': {
        const trade = parseTrade(frame);
        if (trade === undefined) {
          this.deps.log.warn('unexpected message frame', { topic: frame.topic });
        }
        else {
          this.handlers.onTrade(trade);
        }
        return;
      }
      case 'subscriptions': {
        this.attempt = 0;
        const fresh = this.status !== 'subscribed';
        this.status = 'subscribed';
        const rejected = Array.isArray(frame.rejected) ? frame.rejected : [];
        if (rejected.length > 0) {
          this.deps.log.error('subscriptions rejected', { rejected });
        }
        this.deps.log.info('subscribed', { subscribed: frame.subscribed });
        this.handlers.onSubscribed(fresh);
        return;
      }
      case 'error':
        this.serverError(socket, frame.error);
        return;
      default:
        return;
    }
  }

  private serverError(socket: SocketLike, error: unknown): void {
    const { code, message } = (typeof error === 'object' && error !== null ? error : {}) as Record<string, unknown>;
    this.deps.log.error('websocket error frame', { code, message });
    if (code === 'auth-revoked') {
      this.forceNewToken = true;
      this.immediate = true;
      this.closed(socket);
    } else if (code === 'server-shutdown') {
      this.immediate = true;
      this.closed(socket);
    } else if (code === 'rate-limit-exceeded') {
      this.timers.push(setTimeout(() => { socket.send(declaration(this.symbols)); }, RATE_LIMIT_WAIT_MS));
    } else if (this.status !== 'subscribed') {
      // The whole declaration failed and this connection has no earlier
      // subscription to keep, so it would stay up with nothing to receive.
      this.closed(socket);
    }
  }

  /** Detaches and closes the current socket. The old connection always closes before a new one opens. */
  private teardown(): void {
    for (const timer of this.timers) {
      clearTimeout(timer);
    }
    this.timers = [];
    const socket = this.socket;
    this.socket = undefined;
    this.live = undefined;
    if (socket === undefined) {
      return;
    }
    socket.onopen = null;
    socket.onmessage = null;
    socket.onclose = null;
    socket.onerror = null;
    try {
      socket.close();
    } catch {
      // Already closed.
    }
  }

  private closed(socket: SocketLike): void {
    if (socket !== this.socket) {
      return;
    }
    this.teardown();
    if (this.stopped) {
      return;
    }
    this.deps.log.warn('websocket disconnected');
    this.scheduleReconnect();
  }

  private scheduleReconnect(): void {
    // A token request can fail after stop().
    if (this.stopped) {
      return;
    }
    this.status = 'connecting';
    const wait = this.immediate
      ? 0
      : Math.min(1000 * 2 ** this.attempt, MAX_BACKOFF_MS) + Math.floor(this.deps.random() * 1000);
    this.immediate = false;
    this.attempt++;
    this.deps.log.info('reconnecting', { inMs: wait, attempt: this.attempt });
    this.timers.push(setTimeout(() => { void this.connect(); }, wait));
  }
}
