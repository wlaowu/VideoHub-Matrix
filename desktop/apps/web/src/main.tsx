import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { ErrorBoundary } from './components/ErrorBoundary';
import { activateTheme } from './theme';
import './styles.css';
import './styles/shell.css';

const root = document.getElementById('root');
if (!root) throw new Error('Application root is missing');

const stopTheme = activateTheme();
if (import.meta.hot) import.meta.hot.dispose(stopTheme);

createRoot(root).render(
  <StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </StrictMode>,
);
