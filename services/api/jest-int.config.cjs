/** @type {import('jest').Config} */
module.exports = {
  preset: 'ts-jest',
  testEnvironment: 'node',
  rootDir: 'src',
  testRegex: '\\.int-spec\\.ts$',
  testTimeout: 60000,
  // jest-int.setup.cjs is FIRST so the DATABASE_URL guard runs before
  // any spec module is loaded. See its header comment for context.
  setupFiles: ['../jest-int.setup.cjs', '../jest.setup.cjs'],
  moduleNameMapper: {
    '^@ai-revenue-manager/shared(.*)$': '<rootDir>/../../../packages/shared/src$1',
    '^(\\.{1,2}/.*)\\.js$': '$1',
  },
  transform: {
    '^.+\\.tsx?$': [
      'ts-jest',
      {
        tsconfig: '<rootDir>/../tsconfig.json',
      },
    ],
  },
};
