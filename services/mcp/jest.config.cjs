/** @type {import('ts-jest').JestConfigWithTsJest} */
module.exports = {
  // Use the ESM-compatible ts-jest preset (required because package.json has "type": "module").
  // Run tests with: NODE_OPTIONS=--experimental-vm-modules jest
  preset: 'ts-jest/presets/default-esm',
  testEnvironment: 'node',
  testMatch: ['**/*.test.ts', '**/*.spec.ts'],
  passWithNoTests: true,
  globalSetup: './jest.setup.cjs',
  // Allow ts-jest to transform files from workspace packages resolved via symlinks.
  // Without this, node_modules symlinks to workspace packages are skipped.
  transformIgnorePatterns: [
    // Ignore everything in node_modules EXCEPT our workspace packages (symlinked)
    '/node_modules/(?!@ai-revenue-manager/)',
    '\\.pnp\\.[^\\/]+$',
  ],
  moduleNameMapper: {
    // Remap .js imports to the TypeScript source so Jest can resolve them.
    // Required because tsconfig uses "module": "NodeNext" which mandates
    // explicit .js extensions in import paths.
    '^(\\.{1,2}/.*)\\.js$': '$1',
  },
  transform: {
    '^.+\\.tsx?$': [
      'ts-jest',
      {
        useESM: true,
        tsconfig: '<rootDir>/tsconfig.json',
      },
    ],
  },
};
