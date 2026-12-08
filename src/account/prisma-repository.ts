import { generateSchema, type SchemaDriver } from '../database/schema.js';
import type { Prisma, PrismaClient } from '../generated/sqlite/client.js';
import {
  accountExists,
  accountMissing,
  diffSymbols,
  type AccountFields,
  type AccountRepository,
} from './repository.js';

/**
 * The client of either database. Both clients are generated from the same models, so they have the same
 * queries. Only the id type differs (`BigInt` in MySQL), and this file passes ids through without reading them.
 */
export type AccountClient = PrismaClient;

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
} as const satisfies Prisma.AccountItemSelect;

/** Account queries on Prisma, with `schema` for the tables themselves. */
export function prismaRepository(db: AccountClient, schema: SchemaDriver): AccountRepository {
  async function touch(tx: Transaction, key: string, at: Date, fields: AccountFields = {}): Promise<number> {
    try {
      const { id } = await tx.account.update({
        where: { key },
        data: { ...fields, updatedAt: at },
        select: { id: true },
      });
      return id;
    } catch (error) {
      throw hasCode(error, 'P2025') ? accountMissing(key) : error;
    }
  }

  return {
    generateSchema: () => generateSchema(schema),

    list: async () =>
      (
        await db.account.findMany({
          select: { key: true, name: true, _count: { select: { items: true } } },
          orderBy: { key: 'asc' },
        })
      ).map(({ key, name, _count }) => ({ key, name, itemCount: _count.items })),

    find: async (key) => {
      const account = await db.account.findUnique({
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
      if (account === null) {
        return undefined;
      }
      return {
        key,
        ...account,
        createdAt: account.createdAt.toISOString(),
        updatedAt: account.updatedAt.toISOString(),
        items: account.items.map((item) => ({
          ...item,
          createdAt: item.createdAt.toISOString(),
          updatedAt: item.updatedAt.toISOString(),
        })),
      };
    },

    create: (key, name, symbols) =>
      db.$transaction(async (tx) => {
        if ((await tx.account.findUnique({ where: { key }, select: { id: true } })) !== null) {
          throw accountExists(key);
        }
        const at = new Date();
        const { id } = await tx.account.create({
          data: { key, name, createdAt: at, updatedAt: at },
          select: { id: true },
        });
        await tx.accountItem.createMany({
          data: symbols.map((symbol) => ({ accountId: id, symbol, createdAt: at, updatedAt: at })),
        });
      }),

    update: (key, { items, ...fields }) =>
      db.$transaction(async (tx) => {
        const at = new Date();
        const id = await touch(tx, key, at, fields);
        if (items === undefined) {
          return;
        }
        const current = await tx.accountItem.findMany({ where: { accountId: id }, select: { symbol: true } });
        const { added, removed } = diffSymbols(
          current.map((item) => item.symbol),
          items,
        );
        await tx.accountItem.deleteMany({ where: { accountId: id, symbol: { in: removed } } });
        await tx.accountItem.createMany({
          data: added.map((symbol) => ({ accountId: id, symbol, createdAt: at, updatedAt: at })),
        });
      }),

    destroy: async (key) => {
      try {
        await db.account.delete({ where: { key }, select: { id: true } });
      } catch (error) {
        throw hasCode(error, 'P2025') ? accountMissing(key) : error;
      }
    },

    attachItems: (key, symbols, fields) =>
      db.$transaction(async (tx) => {
        const at = new Date();
        const id = await touch(tx, key, at);
        await tx.accountItem.createMany({
          data: symbols.map((symbol) => ({ accountId: id, symbol, ...fields, createdAt: at, updatedAt: at })),
        });
      }),

    updateItems: (key, symbols, fields) =>
      db.$transaction(async (tx) => {
        const at = new Date();
        const id = await touch(tx, key, at);
        await tx.accountItem.updateMany({
          where: { accountId: id, symbol: { in: [...symbols] } },
          data: { ...fields, updatedAt: at },
        });
      }),

    detachItems: (key, symbols) =>
      db.$transaction(async (tx) => {
        const id = await touch(tx, key, new Date());
        await tx.accountItem.deleteMany({ where: { accountId: id, symbol: { in: [...symbols] } } });
      }),

    close: () => db.$disconnect(),
  };
}