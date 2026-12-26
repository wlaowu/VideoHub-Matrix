import { lazy, Suspense, useSyncExternalStore } from 'react';
import logo from '../../../crates/desktop-shell/icons/source.svg';

declare const __WORKSTATION_DEV_SERVER__: boolean;

function Startup() {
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
  const onWorkstation = () => window.location.hash === '#workstation';
  function watchLocation(refresh: () => void) {
    window.addEventListener('hashchange', refresh);
    return () => window.removeEventListener('hashchange', refresh);
  }

  return function DevelopmentEntry() {
    const showLab = useSyncExternalStore(watchLocation, onWorkstation, onWorkstation);
    if (!showLab) return <Startup />;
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

export const App = __WORKSTATION_DEV_SERVER__ ? createDevelopmentEntry() : Startup;
