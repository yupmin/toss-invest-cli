import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/mock/**/*.test.ts'],
    environment: 'node',
    restoreMocks: true,
    hookTimeout: 60_000,
    testTimeout: 60_000,
  },
});