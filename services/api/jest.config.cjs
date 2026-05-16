// Coverage floor is held in coverage-baseline.json so a PR that improves
// coverage produces a clean one-line diff on the baseline file.
// Bump via `node scripts/ratchet-coverage.cjs` — never edit the JSON by
// hand. The ratchet only raises the floor; CI's --check-no-drop step
// fails if anyone lowers it without justification.
const coverageBaseline = require('./coverage-baseline.json');

/** @type {import('jest').Config} */
module.exports = {
  // SWC instead of ts-jest — type-checking is enforced separately by
  // `pnpm check-types` (and lint-api in CI), so we don't need ts-jest's
  // slower in-test type pass. SWC cuts the jest run roughly 3-5×.
  testEnvironment: 'node',
  rootDir: '.',
  testMatch: ['<rootDir>/src/**/*.spec.ts', '<rootDir>/prisma/__tests__/**/*.spec.ts'],
  setupFiles: ['<rootDir>/jest.setup.cjs'],
  moduleNameMapper: {
    // Map workspace packages to their source. Without this, jest follows
    // each package's main → ./dist/index.js, which is empty in CI when we
    // don't pre-build via turbo. Mapping to src keeps tests independent
    // of any build step.
    '^@ai-revenue-manager/shared(.*)$': '<rootDir>/../../packages/shared/src$1',
    '^@ai-revenue-manager/mcp-tools(.*)$': '<rootDir>/../../packages/mcp-tools/src$1',
    '^(\\.{1,2}/.*)\\.js$': '$1',
  },
  transform: {
    '^.+\\.tsx?$': [
      '@swc/jest',
      {
        jsc: {
          parser: { syntax: 'typescript', tsx: false, decorators: true },
          transform: { legacyDecorator: true, decoratorMetadata: true },
          target: 'es2022',
        },
        // `strict: false` keeps exports mutable so `jest.spyOn(module, 'fn')`
        // can monkey-patch them. SWC's default CommonJS output uses
        // Object.defineProperty with `configurable: false` on each export —
        // exactly what jest needs to redefine.
        module: { type: 'commonjs', strict: false, strictMode: true },
      },
    ],
  },
  collectCoverageFrom: [
    'src/**/*.ts',
    '!src/**/*.spec.ts',
    '!src/**/*.int-spec.ts',
    '!src/**/*.e2e-spec.ts',
    '!src/main.ts',
    '!src/test/**',
  ],
  coverageReporters: ['text', 'json-summary', 'lcov'],
  coverageThreshold: {
    global: coverageBaseline,
  },
};
