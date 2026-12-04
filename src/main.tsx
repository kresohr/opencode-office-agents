import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './styles/theme.css';
import './styles/shell.css';
import App from './App';
import { ErrorBoundary } from './ui/ErrorBoundary';
import { useStore } from './state/store';

if (typeof window !== 'undefined' && window.office) {
  useStore.getState().init();
}

const rootEl = document.getElementById('root');
if (!rootEl) throw new Error('Root element #root not found');

createRoot(rootEl).render(
  <StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </StrictMode>,
);
