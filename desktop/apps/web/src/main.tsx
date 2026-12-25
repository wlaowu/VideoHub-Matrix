import React from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { installFrontendDiagnostics } from './api/diagnostics';
import { ErrorBoundary } from './components/ErrorBoundary';
import './styles.css';
import './styles/shell.css';
import './styles/tasks.css';
import './styles/process.css';
import './styles/auth.css';
import './styles/channels.css';
import './styles/services.css';

installFrontendDiagnostics();

const root = document.getElementById('root');
if (!root) throw new Error('Application root is missing');
const Preview =
  import.meta.env.DEV && location.pathname === '/__ui'
    ? React.lazy(() =>
        import('./preview/UiShowcase').then((module) => ({ default: module.UiShowcase })),
      )
    : null;
createRoot(root).render(
  <React.StrictMode>
    <ErrorBoundary>
      {Preview ? (
        <React.Suspense fallback={<p role="status">正在读取组件预览…</p>}>
          <Preview />
        </React.Suspense>
      ) : (
        <App />
      )}
    </ErrorBoundary>
  </React.StrictMode>,
);
