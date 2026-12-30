import { lazy, Suspense, useSyncExternalStore } from 'react';
import logo from '../../../crates/desktop-shell/icons/source.svg';

declare const __WORKSTATION_DEV_SERVER__: boolean;
declare const __WEB_SERVE__: boolean;

const Device = lazy(() => import('./features/device/Device'));

function Startup() {
  if (typeof window !== 'undefined' && '__MATRIX_STATION__' in window)
    return (
      <Suspense fallback={<main role="status">正在打开工作站…</main>}>
        <Device />
      </Suspense>
    );
  return (
    <main className="desktop-shell">
      <img src={logo} width={76} height={76} alt="" />
      <h1 translate="no">VideoHub Matrix</h1>
      <p role="status">桌面端已启动</p>
    </main>
  );
}

// Only the browser regression suite requests this fixture.
function createTestEntry() {
  const Workstation = lazy(() => import('./features/workstation/Workstation'));
  const locationHash = () => window.location.hash;
  function watchLocation(refresh: () => void) {
    window.addEventListener('hashchange', refresh);
    return () => window.removeEventListener('hashchange', refresh);
  }

  return function TestEntry() {
    const route = useSyncExternalStore(watchLocation, locationHash, locationHash);
    if (typeof window !== 'undefined' && '__MATRIX_STATION__' in window) return <Startup />;
    if (route !== '#workstation') return <Startup />;
    return (
      <Suspense
        fallback={
          <main className="desktop-shell" role="status">
            正在打开工作站…
          </main>
        }
      >
        <Workstation />
      </Suspense>
    );
  };
}

export const App = __WEB_SERVE__ && __WORKSTATION_DEV_SERVER__ ? createTestEntry() : Startup;
