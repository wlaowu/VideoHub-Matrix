import { lazy, Suspense } from 'react';
import { createRoot } from 'react-dom/client';
import { LoadingState } from '@videobuddy/platform-ui/components/ui/LoadingState';
import { TooltipProvider } from '@videobuddy/platform-ui/components/ui/Tooltip';
import './theme.css';

const AdminApp = lazy(() => import('./AdminApp'));
const root = document.getElementById('root');
if (!root) throw new Error('Missing #root element');

createRoot(root).render(
  <TooltipProvider>
    <Suspense
      fallback={
        <main
          className="story-session-loading"
          data-login={location.pathname === '/admin/login' || undefined}
        >
          <LoadingState label="正在加载管理台" />
        </main>
      }
    >
      <AdminApp />
    </Suspense>
  </TooltipProvider>,
);
