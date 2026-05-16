import { defineConfig } from 'vitest/config';
import { resolve } from 'node:path';
// Coverage floor is held in coverage-baseline.json so PR diffs of the
// baseline are clean one-liners. Bump via `node scripts/ratchet-coverage.cjs`
// at the repo root — never edit the JSON by hand. CI's --check-no-drop
// step fails if anyone lowers it without justification.
import coverageBaseline from './coverage-baseline.json' with { type: 'json' };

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
    // CI's node:20-alpine docker runner is meaningfully slower than local —
    // tests that complete in <1s on a dev machine routinely cross Vitest's
    // default 5000ms timeout in CI (see pipeline #9 trace). 20s gives real
    // breathing room without masking genuine hangs.
    testTimeout: 20000,
    hookTimeout: 20000,
    // Threads pool reuses worker threads instead of spinning up a fresh
    // Node process per file (the default `forks` pool). For our 67-file
    // suite the per-file startup cost dominates; threads typically run
    // 2-3× faster. Isolation is still enforced — vitest gives each test
    // file its own module graph.
    pool: 'threads',
    coverage: {
      provider: 'v8',
      include: ['src/**/*.{ts,tsx}'],
      exclude: ['src/**/*.test.{ts,tsx}', 'src/**/*.d.ts', 'src/main.tsx', 'src/vite-env.d.ts'],
      reporter: ['text', 'json-summary', 'lcov'],
      thresholds: coverageBaseline,
    },
  },
});
