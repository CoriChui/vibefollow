import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { resolve } from 'node:path';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 4731,
  },
  resolve: {
    alias: {
      '@': resolve(__dirname, './src'),
      // Map workspace shared package to its TypeScript source so Vite can emit ESM
      // directly — the compiled `dist/` is CommonJS (NodeNext + no `"type":"module"`)
      // for NestJS, which Vite cannot ingest as ESM-named-imports.
      '@ai-revenue-manager/shared': resolve(__dirname, '../../packages/shared/src/index.ts'),
    },
  },
});
