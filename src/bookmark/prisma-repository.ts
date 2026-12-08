import { generateSchema, type SchemaDriver } from '../database/schema.js';
import type { PrismaClient } from '../generated/sqlite/client.js';
import type { BookmarkSymbolRepository } from './repository.js';

export type BookmarkClient = PrismaClient;

export function prismaBookmarkRepository(db: BookmarkClient, schema: SchemaDriver): BookmarkSymbolRepository {
  return {
    generateSchema: () => generateSchema(schema),

    list: async () =>
      (
        await db.bookmarkSymbol.findMany({
          select: { symbol: true, createdAt: true, updatedAt: true },
          orderBy: { id: 'asc' },
        })
      ).map((row) => ({
        symbol: row.symbol,
        createdAt: row.createdAt.toISOString(),
        updatedAt: row.updatedAt.toISOString(),
      })),

    add: async (symbols) => {
      const present = new Set(
        (
          await db.bookmarkSymbol.findMany({
            where: { symbol: { in: [...symbols] } },
            select: { symbol: true },
          })
        ).map((row) => row.symbol),
      );
      const added: string[] = [];
      const at = new Date();
      for (const symbol of symbols) {
        if (present.has(symbol)) {
          continue;
        }
        await db.bookmarkSymbol.create({ data: { symbol, createdAt: at, updatedAt: at } });
        added.push(symbol);
      }
      return added;
    },

    remove: async (symbols) => {
      const rows = await db.bookmarkSymbol.findMany({
        where: { symbol: { in: [...symbols] } },
        select: { symbol: true },
      });
      const found = new Set(rows.map((row) => row.symbol));
      const removed = symbols.filter((symbol) => found.has(symbol));
      if (removed.length > 0) {
        await db.bookmarkSymbol.deleteMany({ where: { symbol: { in: removed } } });
      }
      return removed;
    },

    close: () => db.$disconnect(),
  };
}