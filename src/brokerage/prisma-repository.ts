import { generateSchema, type SchemaDriver } from '../database/schema.js';
import type { Prisma, PrismaClient } from '../generated/sqlite/client.js';
import {
  brokerageExists,
  brokerageMissing,
  diffSymbols,
  type BrokerageFields,
  type BrokerageRepository,
} from './repository.js';

/**
 * The client of either database. Both clients are generated from the same models, so they have the same
 * queries. Only the id type differs (`BigInt` in MySQL), and this file passes ids through without reading them.
 */
export type BrokerageClient = PrismaClient;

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
} as const satisfies Prisma.BrokerageItemSelect;

/** Brokerage queries on Prisma, with `schema` for the tables themselves. */
export function prismaRepository(db: BrokerageClient, schema: SchemaDriver): BrokerageRepository {
  async function touch(tx: Transaction, key: string, at: Date, fields: BrokerageFields = {}): Promise<number> {
    try {
      const { id } = await tx.brokerage.update({
        where: { key },
        data: { ...fields, updatedAt: at },
        select: { id: true },
      });
      return id;
    } catch (error) {
      throw hasCode(error, 'P2025') ? brokerageMissing(key) : error;
    }
  }

  return {
    generateSchema: () => generateSchema(schema),

    list: async () =>
      (
        await db.brokerage.findMany({
          select: { key: true, name: true, _count: { select: { items: true } } },
          orderBy: { key: 'asc' },
        })
      ).map(({ key, name, _count }) => ({ key, name, itemCount: _count.items })),

    find: async (key) => {
      const account = await db.brokerage.findUnique({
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
        if ((await tx.brokerage.findUnique({ where: { key }, select: { id: true } })) !== null) {
          throw brokerageExists(key);
        }
        const at = new Date();
        const { id } = await tx.brokerage.create({
          data: { key, name, createdAt: at, updatedAt: at },
          select: { id: true },
        });
        await tx.brokerageItem.createMany({
          data: symbols.map((symbol) => ({ brokerageId: id, symbol, createdAt: at, updatedAt: at })),
        });
      }),

    update: (key, { items, ...fields }) =>
      db.$transaction(async (tx) => {
        const at = new Date();
        const id = await touch(tx, key, at, fields);
        if (items === undefined) {
          return;
        }
        const current = await tx.brokerageItem.findMany({ where: { brokerageId: id }, select: { symbol: true } });
        const { added, removed } = diffSymbols(
          current.map((item) => item.symbol),
          items,
        );
        await tx.brokerageItem.deleteMany({ where: { brokerageId: id, symbol: { in: removed } } });
        await tx.brokerageItem.createMany({
          data: added.map((symbol) => ({ brokerageId: id, symbol, createdAt: at, updatedAt: at })),
        });
      }),

    destroy: async (key) => {
      try {
        await db.brokerage.delete({ where: { key }, select: { id: true } });
      } catch (error) {
        throw hasCode(error, 'P2025') ? brokerageMissing(key) : error;
      }
    },

    attachItems: (key, symbols, fields) =>
      db.$transaction(async (tx) => {
        const at = new Date();
        const id = await touch(tx, key, at);
        await tx.brokerageItem.createMany({
          data: symbols.map((symbol) => ({ brokerageId: id, symbol, ...fields, createdAt: at, updatedAt: at })),
        });
      }),

    updateItems: (key, symbols, fields) =>
      db.$transaction(async (tx) => {
        const at = new Date();
        const id = await touch(tx, key, at);
        await tx.brokerageItem.updateMany({
          where: { brokerageId: id, symbol: { in: [...symbols] } },
          data: { ...fields, updatedAt: at },
        });
      }),

    detachItems: (key, symbols) =>
      db.$transaction(async (tx) => {
        const id = await touch(tx, key, new Date());
        await tx.brokerageItem.deleteMany({ where: { brokerageId: id, symbol: { in: [...symbols] } } });
      }),

    close: () => db.$disconnect(),
  };
}