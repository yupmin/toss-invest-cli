import type { SchemaDriver } from './schema.js';

export type LegacyBookmarkMigration = readonly string[];

const SQLITE_FROM_BOOKMARKS = [
  'ALTER TABLE "bookmarks" RENAME TO "brokerages"',
  'ALTER TABLE "bookmark_items" RENAME TO "brokerage_items"',
  'ALTER TABLE "brokerage_items" RENAME COLUMN "bookmark_id" TO "brokerage_id"',
] as const satisfies LegacyBookmarkMigration;

const MYSQL_FROM_BOOKMARKS = [
  'RENAME TABLE `bookmarks` TO `brokerages`, `bookmark_items` TO `brokerage_items`',
  'ALTER TABLE `brokerage_items` CHANGE COLUMN `bookmark_id` `brokerage_id` BIGINT UNSIGNED NOT NULL',
] as const satisfies LegacyBookmarkMigration;

const SQLITE_FROM_ACCOUNTS = [
  'ALTER TABLE "accounts" RENAME TO "brokerages"',
  'ALTER TABLE "account_items" RENAME TO "brokerage_items"',
  'ALTER TABLE "brokerage_items" RENAME COLUMN "account_id" TO "brokerage_id"',
] as const satisfies LegacyBookmarkMigration;

const MYSQL_FROM_ACCOUNTS = [
  'RENAME TABLE `accounts` TO `brokerages`, `account_items` TO `brokerage_items`',
  'ALTER TABLE `brokerage_items` CHANGE COLUMN `account_id` `brokerage_id` BIGINT UNSIGNED NOT NULL',
] as const satisfies LegacyBookmarkMigration;

const MIGRATION_STATEMENTS = {
  sqlite: { bookmarks: SQLITE_FROM_BOOKMARKS, accounts: SQLITE_FROM_ACCOUNTS },
  mysql: { bookmarks: MYSQL_FROM_BOOKMARKS, accounts: MYSQL_FROM_ACCOUNTS },
} as const;

function statementsFor(
  kind: 'sqlite' | 'mysql',
  hasItems: boolean,
  from: 'bookmarks' | 'accounts',
): LegacyBookmarkMigration {
  const all = MIGRATION_STATEMENTS[kind][from];
  return hasItems ? all : all.slice(0, 1);
}

/** Main portfolio tables include `deposit`; new bookmark groups use other table names. */
function isLegacyPortfolioTable(columnNames: readonly string[]): boolean {
  return columnNames.includes('deposit');
}

/** Returns migration SQL when legacy portfolio tables exist and `brokerages` does not. */
export async function legacyBookmarkMigration(
  columns: SchemaDriver['columns'],
  kind: 'sqlite' | 'mysql',
): Promise<LegacyBookmarkMigration> {
  const brokerages = await columns('brokerages');
  if (brokerages.length > 0) {
    return [];
  }
  const bookmarks = await columns('bookmarks');
  if (bookmarks.length > 0 && isLegacyPortfolioTable(bookmarks.map((column) => column.name))) {
    const items = await columns('bookmark_items');
    return statementsFor(kind, items.length > 0, 'bookmarks');
  }
  const accounts = await columns('accounts');
  if (accounts.length > 0 && isLegacyPortfolioTable(accounts.map((column) => column.name))) {
    const items = await columns('account_items');
    return statementsFor(kind, items.length > 0, 'accounts');
  }
  return [];
}