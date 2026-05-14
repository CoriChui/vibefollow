import { defineConfig } from 'vitest/config';
import { resolve } from 'node:path';

export default defineConfig({
  resolve: {
    alias: {
      '@': resolve(__dirname, './src'),
    },
  },
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: ['./vitest.setup.ts'],
    coverage: {
      provider: 'v8',
      // Coverage floor — applies when --coverage is passed (CI gate).
      // Locked at slightly below the 2026-05-14 baseline (statements
      // 70.43 / branches 75.37 / functions 59.01 / lines 70.43). The
      // strategy-comparison route alone drags statements down (7.65%);
      // accept that for now and tighten when more routes land.
      include: ['src/**/*.{ts,tsx}'],
      exclude: ['src/**/*.test.{ts,tsx}', 'src/**/*.d.ts', 'src/main.tsx', 'src/vite-env.d.ts'],
      thresholds: {
        statements: 68,
        branches: 72,
        functions: 56,
        lines: 68,
      },
    },
  },
});
