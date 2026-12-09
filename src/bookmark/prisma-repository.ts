import { generateSchema, type SchemaDriver } from '../database/schema.js';
import type { Prisma, PrismaClient } from '../generated/sqlite/client.js';
import {
  bookmarkExists,
  bookmarkMissing,
  type BookmarkFields,
  type BookmarkRepository,
} from './repository.js';

export type BookmarkClient = PrismaClient;

type Transaction = Prisma.TransactionClient;

function hasCode(error: unknown, code: string): boolean {
  return (error as { code?: unknown } | undefined)?.code === code;
}

const ITEM_SELECT = {
  symbol: true,
  createdAt: true,
  updatedAt: true,
} as const satisfies Prisma.BookmarkGroupItemSelect;

export function prismaBookmarkRepository(db: BookmarkClient, schema: SchemaDriver): BookmarkRepository {
  async function touch(tx: Transaction, key: string, at: Date, fields: BookmarkFields = {}): Promise<number> {
    try {
      const { id } = await tx.bookmarkGroup.update({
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
        await db.bookmarkGroup.findMany({
          select: { key: true, name: true, _count: { select: { items: true } } },
          orderBy: { key: 'asc' },
        })
      ).map(({ key, name, _count }) => ({ key, name, itemCount: _count.items })),

    find: async (key) => {
      const group = await db.bookmarkGroup.findUnique({
        where: { key },
        select: {
          name: true,
          createdAt: true,
          updatedAt: true,
          items: { select: ITEM_SELECT, orderBy: { id: 'asc' } },
        },
      });
      if (group === null) {
        return undefined;
      }
      return {
        key,
        name: group.name,
        createdAt: group.createdAt.toISOString(),
        updatedAt: group.updatedAt.toISOString(),
        items: group.items.map((item) => ({
          symbol: item.symbol,
          createdAt: item.createdAt.toISOString(),
          updatedAt: item.updatedAt.toISOString(),
        })),
      };
    },

    create: (key, name, symbols) =>
      db.$transaction(async (tx) => {
        if ((await tx.bookmarkGroup.findUnique({ where: { key }, select: { id: true } })) !== null) {
          throw bookmarkExists(key);
        }
        const at = new Date();
        const { id } = await tx.bookmarkGroup.create({
          data: { key, name, createdAt: at, updatedAt: at },
          select: { id: true },
        });
        if (symbols.length > 0) {
          await tx.bookmarkGroupItem.createMany({
            data: symbols.map((symbol) => ({ groupId: id, symbol, createdAt: at, updatedAt: at })),
          });
        }
      }),

    update: (key, fields) =>
      db.$transaction(async (tx) => {
        await touch(tx, key, new Date(), fields);
      }),

    destroy: async (key) => {
      try {
        await db.bookmarkGroup.delete({ where: { key }, select: { id: true } });
      } catch (error) {
        throw hasCode(error, 'P2025') ? bookmarkMissing(key) : error;
      }
    },

    attachItems: (key, symbols) =>
      db.$transaction(async (tx) => {
        const at = new Date();
        const id = await touch(tx, key, at);
        await tx.bookmarkGroupItem.createMany({
          data: symbols.map((symbol) => ({ groupId: id, symbol, createdAt: at, updatedAt: at })),
        });
      }),

    detachItems: (key, symbols) =>
      db.$transaction(async (tx) => {
        const id = await touch(tx, key, new Date());
        await tx.bookmarkGroupItem.deleteMany({ where: { groupId: id, symbol: { in: [...symbols] } } });
      }),

    close: () => db.$disconnect(),
  };
}