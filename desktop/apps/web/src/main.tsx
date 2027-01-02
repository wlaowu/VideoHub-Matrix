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

const appRoot = createRoot(root);
function render(View: typeof App) {
  appRoot.render(
    <StrictMode>
      <ErrorBoundary>
        <View />
      </ErrorBoundary>
    </StrictMode>,
  );
}
render(App);
if (import.meta.hot) {
  import.meta.hot.accept('./App', (updated) => {
    if (updated) render(updated.App);
  });
}
