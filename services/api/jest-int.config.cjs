/** @type {import('jest').Config} */
module.exports = {
  preset: 'ts-jest',
  testEnvironment: 'node',
  rootDir: 'src',
  testRegex: '\\.int-spec\\.ts$',
  testTimeout: 60000,
  setupFiles: ['../jest.setup.cjs'],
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
