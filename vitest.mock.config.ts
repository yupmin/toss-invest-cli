import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/mock/**/*.test.ts'],
    environment: 'node',
    restoreMocks: true,
    maxWorkers: 1,
    hookTimeout: 180_000,
    testTimeout: 120_000,
  },
});