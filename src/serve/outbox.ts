import { setTimeout as delay } from 'node:timers/promises';
import { redactUrl, type Logger } from './log.js';
import type { AlertStore, Delivery } from './store.js';

export interface OutboxDeps {
  store: AlertStore;
  log: Logger;
  fetch: (url: string, init: RequestInit) => Promise<Response>;
  /** Where each webhook named in the database is sent. */
  webhooks: WebhookConfig[];
  now: () => number;
  random: () => number;
}

type AttemptResult =
  | { kind: 'success'; httpStatus: number }
  | { kind: 'retryable'; httpStatus: number | undefined; error: string }
  | { kind: 'permanent'; httpStatus: number | undefined; error: string };

export interface WebhookConfig {
  name: string;
  url: string;
  /** Sent as a Bearer token. */
  key: string;
}

const GROK_BOT = 'grok-bot';
export const WEBHOOK_URL_ENV = 'GROK_BOT_WEBHOOK_URL';
/** The variable that holds the Grok Bot webhook key. Every webhook is sent with it. */
export const WEBHOOK_KEY_ENV = 'GROK_BOT_WEBHOOK_KEY';

const TIMEOUT_MS = 10_000;
/** Retries after the first attempt, so a delivery gets at most 4 attempts. */
const MAX_RETRIES = 3;

/** Why `value` cannot be a webhook URL, or `undefined` when it can. */
export function webhookUrlProblem(value: string): string | undefined {
  try {
    const url = new URL(value);
    if (url.protocol === 'https:') return undefined;
    if (url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) return undefined;
  } catch {
    return `${WEBHOOK_URL_ENV} is not a URL`;
  }
  return `${WEBHOOK_URL_ENV} must be an https URL (http only for localhost)`;
}

/** The Grok Bot webhook when its URL is set. Throws on a URL it must not send to, or when the key is missing. */
export function grokBotWebhook(env: NodeJS.ProcessEnv): WebhookConfig | undefined {
  const url = env[WEBHOOK_URL_ENV]?.trim();
  if (url === undefined || url === '') return undefined;
  const problem = webhookUrlProblem(url);
  if (problem !== undefined) throw new Error(problem);
  const key = bearerToken(env[WEBHOOK_KEY_ENV]);
  if (key === undefined) throw new Error(`${WEBHOOK_KEY_ENV} is not set. Run alert update-grok-bot-webhook.`);
  return { name: GROK_BOT, url, key };
}

/** POSTs `body` with the key as a Bearer token. Resolves to the response, or the error it failed with. */
export async function postWebhook(
  fetchFn: OutboxDeps['fetch'],
  webhook: WebhookConfig,
  eventId: string,
  body: string,
): Promise<Response | Error> {
  try {
    const response = await fetchFn(webhook.url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${webhook.key}`,
        'Idempotency-Key': eventId,
        'X-Event-Id': eventId,
      },
      body,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    await response.body?.cancel();
    return response;
  } catch (error) {
    return error instanceof Error ? error : new Error(String(error));
  }
}

/**
 * The key from a secret variable. Grok Bot shows both the key and the full
 * `Authorization: Bearer <key>` header, so either may have been pasted.
 */
export function bearerToken(secret: string | undefined): string | undefined {
  const key = secret?.trim().replace(/^authorization\s*:\s*/i, '').replace(/^bearer(\s+|$)/i, '').trim();
  return key === undefined || key === '' ? undefined : key;
}

/** 2xx succeeds. 429, 5xx and network errors retry. Any other status is final. */
export function classify(outcome: Response | Error): AttemptResult {
  if (outcome instanceof Error) return { kind: 'retryable', httpStatus: undefined, error: outcome.message };
  const { status } = outcome;
  if (status >= 200 && status < 300) return { kind: 'success', httpStatus: status };
  const error = `HTTP ${String(status)}`;
  if (status === 429 || status >= 500) return { kind: 'retryable', httpStatus: status, error };
  return { kind: 'permanent', httpStatus: status, error };
}

/** A PROCESSING delivery is taken back once its lease, the HTTP timeout plus a grace period, runs out. */
const LEASE_MS = TIMEOUT_MS + 30_000;

/** 5s, 10s, 20s, ... capped at 10 minutes, plus up to 1s of jitter. */
export function retryDelayMs(attempt: number, random: () => number): number {
  return Math.min(5000 * 2 ** (attempt - 1), 600_000) + Math.floor(random() * 1000);
}

/**
 * Sends committed alerts to their webhooks. Each pass takes back expired
 * leases, claims due deliveries and posts them outside any transaction.
 * Delivery is at least once: the receiver deduplicates by `eventId`.
 */
export class OutboxWorker {
  private wake: (() => void) | undefined;
  private stopped = false;
  private loop: Promise<void> | undefined;

  constructor(private readonly deps: OutboxDeps) {}

  start(intervalMs = 1000): void {
    this.loop = (async () => {
      while (!this.stopped) {
        await this.runOnce();
        await new Promise<void>((resolve) => {
          this.wake = resolve;
          void delay(intervalMs).then(resolve);
        });
      }
    })();
  }

  /** Starts the next pass now instead of at the next tick. */
  notify(): void {
    this.wake?.();
  }

  /** Waits for in-flight deliveries to finish. */
  async stop(): Promise<void> {
    this.stopped = true;
    this.notify();
    await this.loop;
  }

  async runOnce(): Promise<void> {
    const { store, log } = this.deps;
    try {
      const recovered = store.recoverLeases(this.deps.now(), MAX_RETRIES + 1);
      if (recovered > 0) log.warn('expired delivery leases recovered', { count: recovered });
      const due = store.claimDue(this.deps.now(), 20, LEASE_MS);
      await Promise.all(due.map((delivery) => this.deliver(delivery)));
    } catch (error) {
      log.error('outbox pass failed', { error: String(error) });
    }
  }

  private async deliver(delivery: Delivery): Promise<void> {
    const webhook = this.deps.webhooks.find((hook) => hook.name === delivery.webhook);
    if (webhook === undefined) {
      this.fail(delivery, `${delivery.webhook} is not configured`);
      return;
    }
    const outcome = await postWebhook(this.deps.fetch, webhook, delivery.eventId, delivery.payload);

    const result = classify(outcome);
    const fields = {
      deliveryId: delivery.id,
      eventId: delivery.eventId,
      webhook: webhook.name,
      url: redactUrl(webhook.url),
      attempt: delivery.attemptCount,
      httpStatus: result.httpStatus,
    };
    const now = this.deps.now();
    if (result.kind === 'success') {
      this.deps.store.finishDelivery(delivery.id, { status: 'SUCCESS', httpStatus: result.httpStatus, at: now });
      this.deps.log.info('webhook delivered', fields);
      return;
    }
    if (result.kind === 'retryable' && delivery.attemptCount <= MAX_RETRIES) {
      const nextRetryAt = now + retryDelayMs(delivery.attemptCount, this.deps.random);
      this.deps.store.finishDelivery(delivery.id, { status: 'RETRY', httpStatus: result.httpStatus, error: result.error, nextRetryAt });
      this.deps.log.warn('webhook failed, will retry', { ...fields, error: result.error, nextRetryAt });
      return;
    }
    this.deps.store.finishDelivery(delivery.id, { status: 'FAILED', httpStatus: result.httpStatus, error: result.error });
    this.deps.log.error('webhook failed', { ...fields, error: result.error });
  }

  /** Fails a claimed delivery without sending it. */
  private fail(delivery: Delivery, error: string): void {
    this.deps.store.finishDelivery(delivery.id, { status: 'FAILED', httpStatus: undefined, error });
    this.deps.log.error('webhook failed', { deliveryId: delivery.id, eventId: delivery.eventId, webhook: delivery.webhook, error });
  }
}
