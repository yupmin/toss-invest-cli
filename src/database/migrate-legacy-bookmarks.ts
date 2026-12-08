import type { SchemaDriver } from './schema.js';

/** Statements to rename pre-account bookmark tables in place. Empty when nothing to do. */
export type LegacyBookmarkMigration = readonly string[];

/** Returns migration SQL when `bookmarks` exists and `accounts` does not. */
export async function legacyBookmarkMigration(
  columns: SchemaDriver['columns'],
  statements: { sqlite: LegacyBookmarkMigration; mysql: LegacyBookmarkMigration },
): Promise<LegacyBookmarkMigration> {
  const legacy = await columns('bookmarks');
  const accounts = await columns('accounts');
  if (legacy.length === 0 || accounts.length > 0) {
    return [];
  }
  const items = await columns('bookmark_items');
  if (items.length === 0) {
    return statements.sqlite.length > 0 ? statements.sqlite.slice(0, 1) : statements.mysql.slice(0, 1);
  }
  return statements.sqlite.length > 0 ? statements.sqlite : statements.mysql;
}

export const SQLITE_LEGACY_BOOKMARK_MIGRATION = [
  'ALTER TABLE "bookmarks" RENAME TO "accounts"',
  'ALTER TABLE "bookmark_items" RENAME TO "account_items"',
  'ALTER TABLE "account_items" RENAME COLUMN "bookmark_id" TO "account_id"',
] as const satisfies LegacyBookmarkMigration;

export const MYSQL_LEGACY_BOOKMARK_MIGRATION = [
  'RENAME TABLE `bookmarks` TO `accounts`, `bookmark_items` TO `account_items`',
  'ALTER TABLE `account_items` CHANGE COLUMN `bookmark_id` `account_id` BIGINT UNSIGNED NOT NULL',
] as const satisfies LegacyBookmarkMigration;