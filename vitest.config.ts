import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    setupFiles: ['./backend/tests/setup.ts'],
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
});
