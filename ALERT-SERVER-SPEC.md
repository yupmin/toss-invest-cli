# 토스증권 Market Alert Server 명세서

토스증권 실시간 체결을 구독해 감시 종목의 목표가 돌파와 급등락을 찾고, Grok Bot Routine webhook으로 알리는 개인용 알림 서버다. `toss-invest-cli alert` 명령 그룹으로 구현했다. 자동 주문은 범위 밖이다.

이 문서는 설계 초안(「토스증권 Market Alert Server 개발 명세서」)을 바탕으로, 구현하면서 바뀐 정책을 반영한 현재 명세다. 설계 결정의 근거는 [ADR 0008](docs/adr/0008-market-alert-server.md)에 있다.

- 상태: 구현 완료, 실계정 WebSocket 구독과 동적 재구독 검증 완료
- 미검증: 장중 실제 알림 발생과 Grok Bot 실전송

# 1. 기술 스택 및 범위

| 영역 | 초안 | 구현 |
| - | - | - |
| 런타임 | Node.js 24 LTS, TypeScript | 같음 |
| 스트림 | ws, RxJS 또는 Ring Buffer | Node 내장 `WebSocket`, 자체 `PriceWindow` (정렬 배열 + 이진 탐색) |
| 관리 | Fastify Management API | `alert` CLI 명령 (commander) |
| 저장소 | SQLite, better-sqlite3, Drizzle ORM | `node:sqlite` (내장), SQL 직접 작성 |
| 설정 | YAML, Zod | 없음. 종목과 규칙은 DB, webhook은 환경변수 |
| 관측 | Pino, prom-client | 한 줄 JSON 로그 (`jsonLogger`), 지표 없음 |
| 배포 | Docker Compose, 영속 볼륨 | 단일 프로세스 실행 (`alert serve`) |

추가된 npm 의존성은 없다. 개인용 수십 종목, 단일 프로세스, 단일 SQLite writer를 가정한다. Kafka와 Redis는 쓰지 않는다.

# 2. 서비스 구성도

```mermaid
flowchart LR
  subgraph CLI["alert 관리 명령 (짧게 실행)"]
    AS[add-symbol / remove-symbol / list-symbol]
    AA[add-alert / remove-alert / list-alert]
    UW[update-grok-bot-webhook]
    TW[test-grok-bot-webhook]
  end

  subgraph SERVE["alert serve (상주 프로세스)"]
    TS[TossTradeStream<br/>구독 선언, PING, 재연결]
    MO[Monitor<br/>가격 창, 규칙 평가, 1초 버킷]
    RL[Reload 타이머 2s<br/>PRAGMA data_version]
    RF[Reference Loader<br/>전일 종가, 당일 고가]
    OB[OutboxWorker<br/>lease, 재시도]
  end

  DB[(SQLite<br/>.state-dir/market-alert.db)]
  ENV[[.env<br/>GROK_BOT_WEBHOOK_URL / KEY]]
  WS[Toss WebSocket<br/>wss://openapi-ws.tossinvest.com/ws/v1]
  REST[Toss REST<br/>/api/v1/stocks, /api/v1/candles]
  GROK[Grok Bot Routine Webhook]

  AS -->|종목 조회| REST
  AS --> DB
  AA --> DB
  UW --> ENV
  TW -->|TEST 이벤트| GROK
  ENV -.->|시작 시 읽음| SERVE

  WS -->|trade:us / trade:kr| TS
  TS -->|PriceEvent| MO
  RF -->|1d 캔들| MO
  REST --> RF
  MO -->|상태 + 이벤트 + 전송 레코드<br/>한 트랜잭션| DB
  MO -->|onAlert| OB
  RL -->|변경 감지| MO
  RL -->|종목 집합 변경 시 setSymbols| TS
  DB --> RL
  OB -->|claim| DB
  OB -->|POST, Bearer, Idempotency-Key| GROK
```

체결은 메모리에서 평가하고, SQLite에는 종목, 규칙, 1초 가격 샘플, 규칙 상태, 이벤트, 전송 레코드를 저장한다. 가격 기록 주기(1초 버킷, 1초마다 배치 커밋)와 규칙 평가 주기(체결마다)는 분리되어 있다.

관리 명령과 `serve`는 같은 DB 파일을 쓴다. 명령이 커밋하면 실행 중인 `serve`가 2초 안에 이를 감지해 다시 읽는다. 재시작할 필요가 없다.

# 3. 토스증권 연동

- WebSocket `wss://openapi-ws.tossinvest.com/ws/v1`, OAuth2 Client Credentials, `Authorization: Bearer` 헤더.
- 구독은 선언형 배열이다. 같은 소켓에 다시 보내면 이전 구독을 대체한다.

```json
[
  {"type":"trade:us","codes":["NVDA","AAPL"]},
  {"type":"trade:kr","codes":["005930"]}
]
```

- 체결 프레임의 topic은 `trade:{us|kr}:{symbol}`이다.
- 계정당 연결 2개, 연결당 구독 100개까지다. `serve` 하나가 연결 하나를 쓴다.
- 60초마다 `PING`을 보낸다. 서버가 heartbeat 두 번 동안 조용하면 재연결한다.
- 재연결은 이전 소켓을 먼저 닫고 1s, 2s, 4s 식으로 최대 60s까지 jitter를 섞어 기다린다.
- `auth-revoked`, 그리고 발급 1분이 지난 토큰의 핸드셰이크 실패는 토큰을 새로 받는다. `rate-limit-exceeded`는 1초 뒤 다시 선언한다.
- 연결마다 첫 구독 응답(`subscriptions` ack)이 오면 모든 규칙을 un-prime하고 기준 시세를 다시 읽는다. 같은 연결에서 종목을 바꿔 다시 선언한 뒤의 응답은 그러지 않는다. 끊김이 없었으므로 기존 종목의 상태를 유지하고, 새 종목은 처음부터 un-prime 상태로 시작한다.
- 역순 체결, 같은 시각·가격·수량의 중복 체결, 0 이하나 유한하지 않은 가격은 버린다.

종목 조회는 `GET /api/v1/stocks?symbols=`를 쓴다. 시장 코드는 다음처럼 바꾼다.

| Toss market | 저장 market |
| - | - |
| KOSPI, KOSDAQ, KR_ETC | KR |
| NYSE, NASDAQ, AMEX, US_ETC | US |
| 그 밖 | 등록 거부 |

# 4. Alert Rule Engine

| 타입 | 기준 | GTE 이벤트 | LTE 이벤트 | threshold 단위 |
| - | - | - | - | - |
| PRICE | 절대 가격 | PRICE_CROSS_ABOVE | PRICE_CROSS_BELOW | 가격, 0보다 커야 함 |
| PERCENT_CHANGE | `window_seconds` 전 가격 | PRICE_SURGE | PRICE_DROP | % |
| DAILY_CHANGE | 전일 종가 | DAILY_SURGE | DAILY_DROP | % |
| TRAILING_DROP | 당일 최고가 | TRAILING_RECOVERY | TRAILING_DROP | % |

VOLUME_SPIKE, MOVING_AVERAGE, RSI는 만들지 않았다.

- 변동률 = (현재가 / 기준가 − 1) × 100.
- `PERCENT_CHANGE`의 기준가는 `t − window` 이하의 가장 최근 가격이다. 그 가격이 `t − 2·window`보다 오래되면 평가하지 않는다. `window_seconds`는 1~3600 정수이고, 이 타입에만 허용된다.
- 전일 종가와 당일 고가는 `/api/v1/candles?interval=1d`에서 읽는다. 거래일은 시장 시간대(America/New_York, Asia/Seoul)의 달력 날짜다. 실패하면 1분 뒤 첫 체결에서 다시 읽는다. 날짜가 바뀌었는데 기준이 아직 없으면 마지막 체결가가 전일 종가를 대신한다. 기준이 바뀌면 `DAILY_CHANGE`와 `TRAILING_DROP`을 un-prime한다.
- 조건이 false에서 true로 바뀔 때만 발송한다. true가 이어지는 동안은 다시 보내지 않는다.
- 시작, 재연결, 새 거래일 뒤, 그리고 새로 추가된 종목의 첫 평가는 현재 조건만 기록(prime)하고 발송하지 않는다.
- cooldown 안의 돌파는 버리고 조건 충족으로 기록한다. 그래서 cooldown이 끝나는 것만으로는 발송하지 않는다. cooldown은 체결 시각 기준이며 기본값은 1800초다.

# 5. SQLite 데이터 모델

## 5.1 ERD

```mermaid
erDiagram
  INSTRUMENTS ||--o{ PRICE_HISTORY : records
  INSTRUMENTS ||--o{ ALERT_RULES : has
  ALERT_RULES ||--o| ALERT_STATES : tracks
  ALERT_RULES ||--o{ ALERT_EVENTS : triggers
  INSTRUMENTS ||--o{ ALERT_EVENTS : concerns
  ALERT_EVENTS ||--o{ WEBHOOK_DELIVERIES : queues
  WEBHOOK_ENDPOINTS ||--o{ WEBHOOK_DELIVERIES : receives

  INSTRUMENTS {
    INTEGER id PK "AUTOINCREMENT"
    TEXT provider "tossinvest"
    TEXT symbol
    TEXT name "Toss 조회 결과"
    TEXT market "US | KR"
    TEXT currency
    INTEGER enabled "0 | 1"
    INTEGER created_at
    INTEGER updated_at
  }
  PRICE_HISTORY {
    INTEGER instrument_id PK,FK
    INTEGER recorded_at PK "1초 버킷 시작"
    REAL price "버킷의 마지막 가격"
    INTEGER volume "버킷 수신량 합"
  }
  ALERT_RULES {
    INTEGER id PK "AUTOINCREMENT"
    INTEGER instrument_id FK
    TEXT name
    TEXT type
    TEXT operator "GTE | LTE"
    REAL threshold
    INTEGER window_seconds "PERCENT_CHANGE만"
    INTEGER cooldown_seconds "기본 1800"
    INTEGER enabled
    INTEGER created_at
    INTEGER updated_at
  }
  ALERT_STATES {
    INTEGER rule_id PK,FK
    INTEGER condition_met
    REAL last_value
    INTEGER last_evaluated_at
    INTEGER last_triggered_at
    INTEGER trigger_count
  }
  ALERT_EVENTS {
    TEXT id PK "UUIDv7"
    INTEGER rule_id FK
    INTEGER instrument_id FK
    TEXT event_type
    REAL price
    REAL reference_price
    REAL change_percent
    TEXT payload "불변 JSON"
    INTEGER triggered_at
  }
  WEBHOOK_ENDPOINTS {
    INTEGER id PK
    TEXT name UK "grok-bot"
    INTEGER enabled
    INTEGER created_at
    INTEGER updated_at
  }
  WEBHOOK_DELIVERIES {
    INTEGER id PK
    TEXT event_id FK
    INTEGER endpoint_id FK
    TEXT status "PENDING|PROCESSING|RETRY|SUCCESS|FAILED"
    INTEGER attempt_count
    INTEGER next_retry_at
    INTEGER last_attempted_at
    INTEGER lease_expires_at
    INTEGER http_status
    TEXT error_message
    INTEGER delivered_at
    INTEGER created_at
  }
```

시간은 모두 UTC epoch 밀리초다. 종목은 `(provider, market, symbol)`로 유일하다. 테이블 정의는 [src/serve/store.ts](src/serve/store.ts)의 `SCHEMA`가 원본이다.

## 5.2 초안과 달라진 점

| 테이블 | 초안 | 현재 | 이유 |
| - | - | - | - |
| `webhook_endpoints` | `url`, `secret_ref`, `timeout_ms`, `max_retries` | `name`, `enabled`만 | URL과 키는 환경변수, timeout과 재시도는 상수. DB에 비밀이나 설정 사본을 두지 않는다. 행은 전송 이력이 가리킬 대상으로만 남는다. |
| `instruments` | YAML에서 시드 | `alert add-symbol`이 Toss 조회 결과로 채움 | `name`, `currency`를 사람이 입력하지 않는다. |
| `alert_rules` | YAML에서 시드, 이후 DB가 원본 | `alert add-alert`로만 추가 | 설정 원본이 하나다. |

## 5.3 스키마 버전

`PRAGMA user_version`으로 관리한다. 현재 버전은 4다.

| 버전 | 변경 |
| - | - |
| 1 | 최초 스키마 |
| 2 | `webhook_endpoints.secret_ref` 삭제 |
| 3 | `webhook_endpoints.url`, `timeout_ms`, `max_retries` 삭제 |
| 4 | `instruments`, `alert_rules`를 `AUTOINCREMENT`로 재생성. 지운 종목과 규칙의 ID를 다시 쓰지 않는다. |

# 6. Transactional Outbox 및 장애 복구

```mermaid
sequenceDiagram
  participant M as Monitor
  participant DB as SQLite
  participant W as OutboxWorker
  participant G as Grok Bot
  M->>DB: BEGIN / alert_states / alert_events / webhook_deliveries / COMMIT
  M-->>W: notify()
  W->>DB: 만료된 lease 회수
  W->>DB: 활성 webhook의 기한이 된 PENDING, RETRY를 PROCESSING으로 claim하고 payload를 읽음 (한 트랜잭션, lease 40s)
  W->>G: POST, Authorization Bearer, Idempotency-Key, X-Event-Id
  alt 2xx
    W->>DB: SUCCESS
  else 429, 5xx, 네트워크 오류
    W->>DB: RETRY, next_retry_at = 5s·2^(n−1) (최대 10분) + jitter
  else 그 밖의 상태
    W->>DB: FAILED
  end
```

- 상태 갱신, 이벤트 생성, 활성 webhook별 전송 레코드 생성은 한 트랜잭션이다. 네트워크 I/O는 트랜잭션 밖에서 한다.
- lease는 HTTP timeout 10초에 30초를 더한 40초다.
- `max_retries = 3`은 최초 시도를 빼고 3번 더 시도한다는 뜻이다. 마지막 시도 중 lease가 끝나면 보내지 않고 FAILED로 둔다.
- 비활성 webhook의 전송은 claim하지 않고 기다린다. URL을 설정하고 다시 시작하면 보낸다. 실행 중 설정에서 사라진 webhook의 전송은 보내지 않고 FAILED로 둔다.
- 보장 수준은 at-least-once다. 발송 중 프로세스가 죽으면 같은 이벤트 ID로 다시 보낸다. Grok Bot은 중복 제거를 문서화하지 않았으므로 Routine이 두 번 돌 수 있다.

# 7. Webhook 계약 및 Grok Routine

```json
{
  "eventId": "019ad0c4-...",
  "eventType": "PRICE_DROP",
  "provider": "tossinvest",
  "symbol": "NVDA",
  "market": "US",
  "currency": "USD",
  "price": 185.25,
  "referencePrice": 190.0,
  "changePercent": -2.5,
  "windowSeconds": 300,
  "ruleName": "NVDA PERCENT_CHANGE LTE -2 300s",
  "threshold": -2,
  "timestamp": "2026-11-27T14:30:00.000Z"
}
```

- `POST`, `Content-Type: application/json`, timeout 10초.
- 헤더는 `Authorization: Bearer <GROK_BOT_WEBHOOK_KEY>`, `Idempotency-Key`, `X-Event-Id`이고, 뒤의 둘은 이벤트 ID다.
- 초안에 없던 `ruleName`, `threshold`를 추가했다. Routine이 어떤 규칙이 울렸는지 알 수 있다.
- `test-grok-bot-webhook`은 `eventType: "TEST"`와 `message`만 담은 이벤트를 같은 헤더로 보낸다.
- URL은 https만 받는다. localhost만 http를 허용한다.

Routine 프롬프트 예시는 초안 그대로다.

```text
Webhook으로 받은 종목, 현재 가격, 변동률과 발생 시간을 바탕으로 급등락의 원인을 분석한다. 기업 공식 발표, 공시, 최근 뉴스, 시장 및 섹터 동향을 확인한다. 확인된 사실과 추측을 구분하고 매수·매도·관망 의견을 참고용으로 한국어로 제공한다. 실제 주문은 실행하지 않는다.
```

# 8. `alert` 명령 (YAML 설정과 관리 API 대체)

초안의 YAML 시드(8장)와 관리 API 후보(10장)를 CLI 명령으로 대체했다. 모든 DB 명령은 `--db <path>`를 받으며 기본값은 `.state-dir/market-alert.db`다.

| 명령 | 역할 |
| - | - |
| `alert serve` | 활성 종목을 구독하고 알림을 보낸다. 종료할 때까지 실행된다. |
| `alert list-symbol` | 종목과 종목별 알림 수를 보여준다. |
| `alert add-symbol <symbol> [--enabled 0\|1]` | Toss에서 조회해 name, market, currency와 함께 추가한다. 이미 있으면 갱신한다. `--enabled` 기본값은 1이다. |
| `alert remove-symbol <symbol>` | 종목과 그 규칙, 상태, 이벤트, 전송, 가격 이력을 지운다. |
| `alert list-alert <symbol>` | 종목의 규칙을 ID와 함께 보여준다. |
| `alert add-alert <symbol> --type --operator --threshold [--window-seconds] [--cooldown-seconds] [--name]` | 규칙을 추가한다. |
| `alert remove-alert <symbol> --id <id>` | 규칙과 그 이력을 지운다. |
| `alert update-grok-bot-webhook [--url] [--key]` | `.env`에 URL, 키 또는 둘 다 쓴다. 주지 않은 값은 그대로 둔다. |
| `alert test-grok-bot-webhook` | 테스트 이벤트를 보내고 응답 상태를 보여준다. |

목록 명령은 다른 명령처럼 `--output`과 `--query` 출력 옵션을 받는다.

```sh
toss-invest-cli alert add-symbol NVDA
toss-invest-cli alert add-symbol 005930 --enabled 0
toss-invest-cli alert add-alert NVDA --type PRICE --operator GTE --threshold 195
toss-invest-cli alert add-alert NVDA --type PERCENT_CHANGE --operator LTE --threshold -2 --window-seconds 300
toss-invest-cli alert update-grok-bot-webhook --url https://... --key 'Authorization: Bearer xxx'
toss-invest-cli alert test-grok-bot-webhook
toss-invest-cli alert serve
```

# 9. 변경된 정책

| 항목 | 초안 | 현재 정책 |
| - | - | - |
| 설정 원본 | YAML 시드 후 SQLite | SQLite 하나. YAML 없음. |
| 종목 등록 | YAML에 symbol, market 직접 기입 | `add-symbol`이 Toss에서 name, market, currency를 조회해 저장. 없는 코드, 상장폐지, 지원하지 않는 시장은 거부. |
| 종목 중지와 삭제 | 비활성화 기본, 물리 삭제 지양 | `--enabled 0`은 중지하고 이력을 남긴다. `remove-symbol`은 관련 행을 모두 물리 삭제한다. |
| 규칙 수정 | `PATCH /alert-rules/:id` | 제자리 수정 없음. 지우고 다시 추가하면 상태와 이력이 초기화된다. |
| 규칙 검증 | 명시적 검증 | `add-alert`가 저장 전에 검사. PRICE는 양수, window는 PERCENT_CHANGE에만 1~3600, cooldown은 0 이상 정수. |
| 구독 수 | 연결당 100 | 활성 종목 100개 상한을 `add-symbol`이 강제. |
| 실행 중 변경 반영 | 재시작 | `PRAGMA data_version`을 2초마다 확인. 바뀌면 다시 읽고, 종목 집합이 바뀌면 같은 소켓에 구독을 다시 선언. 남은 규칙의 상태와 남은 종목의 가격 창은 유지. 다시 읽기에 실패하면 다음 주기에 다시 시도. 지운 종목의 아직 쓰지 않은 가격 샘플은 버림. 활성 종목이 0이 되면 마지막 구독을 유지하고 체결을 무시. |
| Webhook URL과 키 | YAML `url: ${WEBHOOK_URL}`, `secret_ref` | `GROK_BOT_WEBHOOK_URL`, `GROK_BOT_WEBHOOK_KEY` 환경변수만. `update-grok-bot-webhook`이 `.env`에 쓴다. 키는 `Authorization: Bearer <key>` 헤더 전체를 붙여 넣어도 된다. |
| Webhook 변경 반영 | YAML 수정 후 재시작 | `serve` 재시작. 시작할 때 URL이 있으면 `grok-bot`을 활성화하고 없으면 비활성화. |
| 시작 조건 | 없음 | 활성 종목이 없으면 시작하지 않는다. URL이 있는데 키가 없으면 시작하지 않는다. URL이 없으면 경고하고 이벤트만 기록한다. |
| timeout, 재시도 | endpoint별 컬럼 | 상수. timeout 10초, `max_retries` 3. |
| heartbeat | YAML `heartbeat_seconds` | 상수 60초. |
| 보관 기간 | 설정 | 상수. 가격 7일, 끝난 전송 90일. 시작할 때와 1시간마다 삭제. |
| 다중 endpoint | `alert_rule_endpoints` 확장 | 만들지 않음. `grok-bot` 하나. |

# 10. 운영 및 저장 정책

```sql
PRAGMA journal_mode = WAL;
PRAGMA synchronous = FULL;
PRAGMA busy_timeout = 5000;
PRAGMA foreign_keys = ON;
```

연결마다 적용한다. DB 파일은 `0600` 권한으로 만든다. 관리 명령과 `serve`가 동시에 쓰면 한쪽이 `busy_timeout`만큼 기다린다.

| 데이터 | 보관 |
| - | - |
| 원본 체결 | 메모리에서 처리 후 버림 |
| Rolling window | 메모리, 최대 60분 + 그 직전 체결 1건 |
| 1초 가격 | 7일 |
| 알림 이벤트 | 삭제하지 않음 |
| Webhook 전송 | SUCCESS, FAILED는 90일 |

로그는 한 줄 JSON이다. API 토큰과 webhook 키를 남기지 않으며, `update-grok-bot-webhook`은 키를 가려서 출력한다.

# 11. 프로젝트 구조

```text
src/
├── commands/
│   ├── alert.ts          # alert 명령 그룹
│   └── serve.ts          # alert serve 조립, reload·flush·purge 타이머
└── serve/
    ├── domain.ts         # 타입, 규칙 종류, 검증, 시장 매핑, 상수
    ├── rules.ts          # measure / step (순수 함수 상태 기계)
    ├── monitor.ts        # 종목별 추적, 가격 창, reload, 1초 버킷
    ├── reference.ts      # 일봉으로 전일 종가, 당일 고가 로드
    ├── toss-stream.ts    # WebSocket 구독, heartbeat, 재연결, setSymbols
    ├── outbox.ts         # webhook 설정, postWebhook, OutboxWorker
    ├── store.ts          # SQLite 스키마, 마이그레이션, 저장소
    ├── log.ts            # JSON 로거
    └── uuid.ts           # UUIDv7
test/serve/, test/commands/alert.test.ts
```

# 12. 완료 기준 점검

| 기준 | 상태 |
| - | - |
| 최초 시세에서 허위 알림 없음 | 테스트 통과 |
| 상향, 하향 돌파 각 1회 | 테스트 통과 |
| 조건 유지 시 중복 없음 | 테스트 통과 |
| cooldown 정책 일치 | 테스트 통과 |
| 데이터 부족 시 변동률 계산 생략 | 테스트 통과 |
| 재연결 후 구독 복구 | 테스트 통과, 실계정 구독 확인 |
| 실행 중 종목 추가, 중지 시 재구독 | 실계정 확인 (ack 수신) |
| 트랜잭션 중 장애 시 부분 저장 없음 | 테스트 통과 |
| 발송 중 종료 후 lease 복구 | 테스트 통과 |
| 429, 5xx 재시도와 4xx 종료 | 테스트 통과 |
| 재시작 시 규칙과 이력 보존 | 테스트 통과 |
| 실제 알림 발생과 Grok Routine 연동 | 미검증. 장중에 `test-grok-bot-webhook`과 실제 알림으로 확인 필요 |

# 13. 남은 사항

- Grok Bot의 멱등 처리 여부. 재전송이 Routine을 두 번 실행할 수 있다.
- 자정(뉴욕 시간)을 넘는 미국 세션은 두 거래일로 나뉜다.
- stream이 놓친 체결은 복구하지 않는다. 짧은 돌파를 놓칠 수 있다.
- 다른 `serve`나 토스 앱이 세 번째 연결을 열면 가장 오래된 연결이 끊긴다.
- 가격은 REAL로 저장한다. Decimal은 채택하지 않았다.
- 만들지 않은 것: HTTP 관리 API, health와 metrics 엔드포인트, Web UI, 다중 endpoint, 거래량과 지표 기반 규칙, Docker 구성.

# 참고 문서

- [토스증권 개발자 문서](https://developers.tossinvest.com/docs)
- [Grok Bot 공식 문서](https://docs.x.ai/grok-bot/skills-routines-and-automations)
- [SQLite WAL](https://www.sqlite.org/wal.html)
- [ADR 0008](docs/adr/0008-market-alert-server.md)
