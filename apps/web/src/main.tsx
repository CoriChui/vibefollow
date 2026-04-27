import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { parseWebEnv } from './lib/env';
import { App } from './app';
import './styles/globals.css';

let env;
try {
  env = parseWebEnv(import.meta.env);
} catch (err) {
  const issues = err instanceof Error ? err.message : String(err);
  const root = document.getElementById('root')!;
  root.innerHTML = `<div style="font-family:monospace;padding:2rem;color:red">
    <h2>Environment configuration error</h2>
    <pre>${issues}</pre>
  </div>`;
  throw err;
}

// env is validated; expose for app usage
export { env };

const rootEl = document.getElementById('root');
if (!rootEl) throw new Error('Root element not found');

createRoot(rootEl).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
