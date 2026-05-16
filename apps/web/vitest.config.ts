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
    // NOTE: tried `pool: 'threads'` for faster per-file startup —
    // pipeline #19 actually got slower (165s → 274s) and several
    // jsdom-backed specs (step-1-project, replies) timed out at 20s
    // under threads in CI. JSDOM + vitest threads is a known
    // compat hazard. Sticking with default `forks` until we have
    // a more invasive parallelism strategy (sharding).
    coverage: {
      provider: 'v8',
      include: ['src/**/*.{ts,tsx}'],
      exclude: ['src/**/*.test.{ts,tsx}', 'src/**/*.d.ts', 'src/main.tsx', 'src/vite-env.d.ts'],
      reporter: ['text', 'json-summary', 'lcov'],
      thresholds: coverageBaseline,
    },
  },
});
