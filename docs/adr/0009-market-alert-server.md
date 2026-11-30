# 0009. Run price alerts from the Toss WebSocket with `alert serve`

- Status: Accepted
- Date: 2026-11-29

## Context

A user wants price alerts on a short list of US and KR stocks, sent to a Grok Bot Routine webhook. The Toss Open API streams trades over a WebSocket. The stream has no snapshot and no sequence numbers, and it allows 2 connections per account and 100 subscriptions per connection. A detected alert must survive a crash between detection and delivery.

## Decision

- `alert serve` is one long-running process. It uses Node's built-in `WebSocket` and `node:sqlite`, with no new npm dependency.
- One SQLite file, `.state-dir/market-alert.db` by default, is the only source of symbols and rules. The `alert` commands manage it. There is no config file. At most 100 symbols are enabled at once.
- `serve` checks `PRAGMA data_version` every 2 seconds and reloads symbols and rules when another process changed the file. When the symbol set changes, it declares the subscription again on the same socket.
- The webhook URL and key come only from `GROK_BOT_WEBHOOK_URL` and `GROK_BOT_WEBHOOK_KEY`. `alert update-grok-bot-webhook` writes them to `.env`. The key never goes in the database.
- There are four rule types: `PRICE`, `PERCENT_CHANGE`, `DAILY_CHANGE` and `TRAILING_DROP`. An alert fires only when its condition goes from false to true. The first evaluation after start, reconnect, a new trading day or a new rule only records the condition. A crossing inside the cooldown is dropped.
- An alert, its event and its webhook deliveries are written in one transaction. A worker sends them after commit with a lease and bounded retries. Delivery is at least once, and every request carries the event ID as `Idempotency-Key`.
- The database keeps only what the code reads. Trades and the per-rule condition stay in memory. The last trigger time and trigger count are stored so the cooldown survives a restart. Per-attempt diagnostics go to the log only.

## Consequences

- Symbols and rules change while `serve` runs. Webhook changes need a restart.
- A restart forgets the in-memory condition, so the first evaluation after it only records the condition again.
- A receiver that does not deduplicate by event ID can see an alert twice.
- Trades the stream drops are not recovered, so a brief crossing can be missed.
- There is no price history to query after the fact.

## Alternatives considered

| Option | Why not |
| --- | --- |
| Symbols and rules in a YAML file | Two sources of truth. A CLI command validates the symbol against Toss before saving it. |
| Webhook settings in the database or `config set` | The key would sit in a file that other tools read. |
| Send the webhook inline when the alert fires | A crash after detection loses the alert. |
| Store trades or price samples | Nothing reads them. |
