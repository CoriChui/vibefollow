import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { resolve } from 'node:path';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 50220,
    // allow the Cloudflare tunnel hostname; leading-dot wildcard covers any sibling kaonstudio.uk subdomain
    allowedHosts: ['aifollowups.kaonstudio.uk', '.kaonstudio.uk', 'localhost'],
    // proxy /api → NestJS so the tunnel can serve everything via a single ingress
    // (browser hits https://aifollowups.kaonstudio.uk/api/... → tunnel → :50220 → here → :54676)
    proxy: {
      '/api': {
        target: 'http://localhost:54676',
        changeOrigin: true,
      },
    },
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
  build: {
    rollupOptions: {
      input: {
        main: resolve(__dirname, 'index.html'),
        demo: resolve(__dirname, 'demo.html'),
      },
    },
  },
});
