import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { DemoPage } from './routes/demo/demo';
import './styles/globals.css';

const rootEl = document.getElementById('root');
if (!rootEl) throw new Error('Root element not found');

createRoot(rootEl).render(
  <StrictMode>
    <DemoPage />
  </StrictMode>,
);
