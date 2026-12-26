import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { registerServiceWorker } from './pwa';
import { announceUpdate } from './shell/update';
import './theme';
import { applyTextSize } from './theme/text-size';

const root = document.getElementById('root');
if (!root) throw new Error('Missing #root');
applyTextSize();
createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

void registerServiceWorker(announceUpdate);
