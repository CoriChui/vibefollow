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
  // Coverage floor — applies only when --coverage is passed (CI gate).
  // Numbers locked at the 2026-05-15 baseline minus a small buffer so
  // the gate trips on real regressions but not noise from a refactor
  // adding a few uncovered fallback branches. Roadmap (not enforced
  // yet, tracked as a dedicated session): branches → 65 (medium-term)
  // → 75 (long-term) by adding error-path tests to send-orchestrator
  // and chat.orchestrator. Never loosen without documenting why.
  collectCoverageFrom: [
    'src/**/*.ts',
    '!src/**/*.spec.ts',
    '!src/**/*.int-spec.ts',
    '!src/**/*.e2e-spec.ts',
    '!src/main.ts',
    '!src/test/**',
  ],
  coverageThreshold: {
    global: {
      statements: 79,
      branches: 57,
      functions: 69,
      lines: 80,
    },
  },
};
