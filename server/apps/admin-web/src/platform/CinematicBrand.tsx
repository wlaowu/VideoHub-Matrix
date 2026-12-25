import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Moon, Sun, Pause, Play } from 'lucide-react';
import { Button } from '@videobuddy/platform-ui/console/controls';
import { Card } from '@videobuddy/platform-ui/console/primitives/card';
import { LakeBirds } from './LakeBirds';
import { animateLake } from './lake';

export type LoginFocus = 'idle' | 'account' | 'password' | 'factor';
export type AuthVisualState = LoginFocus | 'submitting' | 'error';

export function CinematicBrand({
  children,
  state = 'idle',
  theme = 'light',
  onTheme,
}: {
  children: ReactNode;
  state?: AuthVisualState;
  theme?: 'light' | 'dark';
  onTheme?: () => void;
}) {
  const light = theme === 'light';
  const [paused, setPaused] = useState(
    () => matchMedia('(prefers-reduced-motion: reduce)').matches,
  );
  const [hidden, setHidden] = useState(document.hidden);
  const [loaded, setLoaded] = useState('');
  const [fallback, setFallback] = useState(false);
  const poster = useRef<HTMLImageElement>(null);
  const surface = useRef<HTMLCanvasElement>(null);
  const lake = useRef<ReturnType<typeof animateLake>>(undefined);
  const running = !paused && !hidden;
  const action = paused ? '播放背景动画' : '暂停背景动画';
  const source = light ? '/assets/login-lake-dawn.webp' : '/assets/login-lake-night.webp';

  useEffect(() => {
    const motion = matchMedia('(prefers-reduced-motion: reduce)');
    const preference = () => setPaused(motion.matches);
    const visibility = () => setHidden(document.hidden);
    motion.addEventListener('change', preference);
    document.addEventListener('visibilitychange', visibility);
    return () => {
      motion.removeEventListener('change', preference);
      document.removeEventListener('visibilitychange', visibility);
    };
  }, []);

  useEffect(() => {
    const canvas = surface.current;
    if (loaded !== source || !canvas || !poster.current) return;
    const lost = () => setFallback(true);
    canvas.addEventListener('webglcontextlost', lost);
    return () => {
      canvas.removeEventListener('webglcontextlost', lost);
      lake.current?.dispose();
      lake.current = undefined;
    };
  }, [source, loaded]);

  useEffect(() => {
    if (loaded !== source || fallback || !surface.current || !poster.current) return;
    if (running && !lake.current) {
      lake.current = animateLake(surface.current, poster.current, !light);
      if (!lake.current) setFallback(true);
    }
    lake.current?.play(running);
  }, [running, light, source, loaded, fallback]);
  return (
    <div className="vb-auth-root" data-auth-state={state}>
      <div className="vb-atrium-backdrop" aria-hidden="true" data-running={running}>
        <img ref={poster} src={source} alt="" onLoad={() => setLoaded(source)} />
        {fallback ? (
          <div className="vb-mist" />
        ) : (
          <canvas ref={surface} width={1672} height={941} />
        )}
        <LakeBirds running={running} />
      </div>
      <div className="vb-login-tools">
        <Button
          variant="secondary"
          size="icon"
          className="vb-chrome-theme"
          aria-label={action}
          title={action}
          onClick={() => setPaused(!paused)}
        >
          {paused ? <Play size={16} aria-hidden="true" /> : <Pause size={16} aria-hidden="true" />}
        </Button>
        {onTheme && (
          <Button
            variant="secondary"
            size="icon"
            className="vb-chrome-theme"
            aria-label="切换主题"
            title={light ? '切换深色模式' : '切换浅色模式'}
            onClick={onTheme}
          >
            {light ? (
              <Moon size={16} strokeWidth={1.8} aria-hidden="true" />
            ) : (
              <Sun size={16} strokeWidth={1.8} aria-hidden="true" />
            )}
          </Button>
        )}
      </div>
      <Card className="vb-crystal-lens" aria-labelledby="admin-login-title">
        {children}
      </Card>
    </div>
  );
}
