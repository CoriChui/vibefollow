// Coverage floor is held in coverage-baseline.json so a PR that improves
// coverage produces a clean one-line diff on the baseline file.
// Bump via `node scripts/ratchet-coverage.cjs` — never edit the JSON by
// hand. The ratchet only raises the floor; CI's --check-no-drop step
// fails if anyone lowers it without justification.
const coverageBaseline = require('./coverage-baseline.json');

/** @type {import('jest').Config} */
module.exports = {
  preset: 'ts-jest',
  testEnvironment: 'node',
  rootDir: '.',
  testMatch: ['<rootDir>/src/**/*.spec.ts', '<rootDir>/prisma/__tests__/**/*.spec.ts'],
  setupFiles: ['<rootDir>/jest.setup.cjs'],
  moduleNameMapper: {
    '^@ai-revenue-manager/shared(.*)$': '<rootDir>/../../packages/shared/src$1',
    '^(\\.{1,2}/.*)\\.js$': '$1',
  },
  transform: {
    '^.+\\.tsx?$': [
      'ts-jest',
      {
        tsconfig: '<rootDir>/tsconfig.json',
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
