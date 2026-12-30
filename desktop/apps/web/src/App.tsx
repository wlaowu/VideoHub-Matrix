import { lazy, Suspense, useSyncExternalStore } from 'react';
import logo from '../../../crates/desktop-shell/icons/source.svg';

declare const __WORKSTATION_DEV_SERVER__: boolean;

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

// Keep the lab route, listeners and lazy chunk out of the default build.
function createDevelopmentEntry() {
  const Workstation = lazy(() => import('./features/workstation/Workstation'));
  const Recovery = lazy(() => import('./features/recovery/Recovery'));
  const locationHash = () => window.location.hash;
  function watchLocation(refresh: () => void) {
    window.addEventListener('hashchange', refresh);
    return () => window.removeEventListener('hashchange', refresh);
  }

  return function DevelopmentEntry() {
    const route = useSyncExternalStore(watchLocation, locationHash, locationHash);
    if (typeof window !== 'undefined' && '__MATRIX_STATION__' in window) return <Startup />;
    const recovery = route === '#recovery' || route.startsWith('#recovery/');
    if (route !== '#workstation' && !recovery) return <Startup />;
    return (
      <Suspense
        fallback={
          <main className="desktop-shell" role="status">
            正在打开工作站…
          </main>
        }
      >
        {recovery ? <Recovery route={route} /> : <Workstation />}
      </Suspense>
    );
  };
}

export const App = __WORKSTATION_DEV_SERVER__ ? createDevelopmentEntry() : Startup;
