import { defineConfig } from 'tsup';

export default defineConfig({
  entry: ['src/cli.ts'],
  format: ['esm'],
  target: 'node20',
  clean: true,
  noExternal: ['@ai-revenue-manager/mcp-tools'],
  banner: { js: '#!/usr/bin/env node' },
  bundle: true,
  outExtension: () => ({ js: '.js' }),
});
