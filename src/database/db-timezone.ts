/**
 * Mariadb/mysql2 `timezone` option for local database connections (accounts and bookmarks).
 *
 * ADR 0008 stores `created_at` and `updated_at` as UTC (`DATETIME(3)` on MySQL,
 * ISO 8601 text on SQLite). The driver must treat column values as UTC when converting to
 * `Date`, which is what `timezone: 'Z'` did on mysql2 and mariadb.
 *
 * This is not `TOSS_INVEST_TIMEZONE` (ADR 0005). That setting affects output only: API commands
 * and `brokerage show` when it is set (`loadBrokerageOutputTimeZone`). Storage and the driver stay
 * UTC. Pointing the MySQL driver at an IANA zone would reinterpret existing UTC rows and break
 * parity with SQLite and with data written under main. When the display zone is unset, `brokerage
 * show` leaves repository timestamps as `...Z`.
 */
export const DATABASE_MYSQL_CONNECTION_TIMEZONE = 'Z' as const;