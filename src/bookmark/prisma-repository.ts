import { generateSchema, type SchemaDriver } from '../database/schema.js';
import type { Prisma, PrismaClient } from '../generated/sqlite/client.js';
import {
  bookmarkExists,
  bookmarkMissing,
  diffSymbols,
  type BookmarkFields,
  type BookmarkRepository,
} from './repository.js';

/**
 * The client of either database. Both clients are generated from the same models, so they have the same
 * queries. Only the id type differs (`BigInt` in MySQL), and this file passes ids through without reading them.
 */
export type BookmarkClient = PrismaClient;

type Transaction = Prisma.TransactionClient;

function hasCode(error: unknown, code: string): boolean {
  return (error as { code?: unknown } | undefined)?.code === code;
}

const ITEM_SELECT = {
  symbol: true,
  quantity: true,
  currency: true,
  averageCost: true,
  createdAt: true,
  updatedAt: true,
} as const satisfies Prisma.BookmarkItemSelect;

/** Bookmark queries on Prisma, with `schema` for the tables themselves. */
export function prismaRepository(db: BookmarkClient, schema: SchemaDriver): BookmarkRepository {
  /**
   * Sets `fields` and `updated_at` on the bookmark and returns its id. Each write transaction starts here:
   * the update locks the bookmark row (MySQL) or the database (SQLite) until the transaction ends, so the
   * reads after it see no concurrent change.
   */
  async function touch(tx: Transaction, key: string, at: Date, fields: BookmarkFields = {}): Promise<number> {
    try {
      const { id } = await tx.bookmark.update({
        where: { key },
        data: { ...fields, updatedAt: at },
        select: { id: true },
      });
      return id;
    } catch (error) {
      throw hasCode(error, 'P2025') ? bookmarkMissing(key) : error;
    }
  }

  return {
    generateSchema: () => generateSchema(schema),

    list: async () =>
      (
        await db.bookmark.findMany({
          select: { key: true, name: true, _count: { select: { items: true } } },
          orderBy: { key: 'asc' },
        })
      ).map(({ key, name, _count }) => ({ key, name, itemCount: _count.items })),

    find: async (key) => {
      const bookmark = await db.bookmark.findUnique({
        where: { key },
        select: {
          name: true,
          deposit: true,
          currency: true,
          createdAt: true,
          updatedAt: true,
          items: { select: ITEM_SELECT, orderBy: { id: 'asc' } },
        },
      });
      if (bookmark === null) {
        return undefined;
      }
      return {
        key,
        ...bookmark,
        createdAt: bookmark.createdAt.toISOString(),
        updatedAt: bookmark.updatedAt.toISOString(),
        items: bookmark.items.map((item) => ({
          ...item,
          createdAt: item.createdAt.toISOString(),
          updatedAt: item.updatedAt.toISOString(),
        })),
      };
    },

    create: (key, name, symbols) =>
      db.$transaction(async (tx) => {
        if ((await tx.bookmark.findUnique({ where: { key }, select: { id: true } })) !== null) {
          throw bookmarkExists(key);
        }
        const at = new Date();
        const { id } = await tx.bookmark.create({
          data: { key, name, createdAt: at, updatedAt: at },
          select: { id: true },
        });
        await tx.bookmarkItem.createMany({
          data: symbols.map((symbol) => ({ bookmarkId: id, symbol, createdAt: at, updatedAt: at })),
        });
      }),

    update: (key, { items, ...fields }) =>
      db.$transaction(async (tx) => {
        const at = new Date();
        const id = await touch(tx, key, at, fields);
        if (items === undefined) {
          return;
        }
        const current = await tx.bookmarkItem.findMany({ where: { bookmarkId: id }, select: { symbol: true } });
        const { added, removed } = diffSymbols(
          current.map((item) => item.symbol),
          items,
        );
        await tx.bookmarkItem.deleteMany({ where: { bookmarkId: id, symbol: { in: removed } } });
        await tx.bookmarkItem.createMany({
          data: added.map((symbol) => ({ bookmarkId: id, symbol, createdAt: at, updatedAt: at })),
        });
      }),

    destroy: async (key) => {
      try {
        await db.bookmark.delete({ where: { key }, select: { id: true } });
      } catch (error) {
        throw hasCode(error, 'P2025') ? bookmarkMissing(key) : error;
      }
    },

    attachItems: (key, symbols, fields) =>
      db.$transaction(async (tx) => {
        const at = new Date();
        const id = await touch(tx, key, at);
        await tx.bookmarkItem.createMany({
          data: symbols.map((symbol) => ({ bookmarkId: id, symbol, ...fields, createdAt: at, updatedAt: at })),
        });
      }),

    updateItems: (key, symbols, fields) =>
      db.$transaction(async (tx) => {
        const at = new Date();
        const id = await touch(tx, key, at);
        await tx.bookmarkItem.updateMany({
          where: { bookmarkId: id, symbol: { in: [...symbols] } },
          data: { ...fields, updatedAt: at },
        });
      }),

    detachItems: (key, symbols) =>
      db.$transaction(async (tx) => {
        const id = await touch(tx, key, new Date());
        await tx.bookmarkItem.deleteMany({ where: { bookmarkId: id, symbol: { in: [...symbols] } } });
      }),

    close: () => db.$disconnect(),
  };
}
