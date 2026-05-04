/** @type {import('ts-jest').JestConfigWithTsJest} */
module.exports = {
  preset: 'ts-jest',
  testEnvironment: 'node',
  testMatch: ['**/*.test.ts', '**/*.spec.ts'],
  passWithNoTests: true,
  globalSetup: './jest.setup.cjs',
  moduleNameMapper: {
    // Remap .js imports to the TypeScript source so Jest can resolve them.
    // Required because tsconfig uses "module": "NodeNext" which mandates
    // explicit .js extensions in import paths.
    '^(\\.{1,2}/.*)\\.js$': '$1',
  },
};
