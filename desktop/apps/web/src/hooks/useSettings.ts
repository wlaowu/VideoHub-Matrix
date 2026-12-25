import { useCallback, useEffect, useRef, useState } from 'react';
import { type Settings } from '../../../../contracts/settings';
import { loadSettings, nativeAvailable, readableError, saveTheme } from '../api/settings';

export function useSettings() {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const mounted = useRef(false);
  const generation = useRef(0);
  const active = useRef(false);

  const reload = useCallback(async () => {
    if (!nativeAvailable || active.current) return;
    const request = ++generation.current;
    active.current = true;
    setBusy(true);
    setError('');
    setSettings(null);
    try {
      const value = await loadSettings();
      if (mounted.current && request === generation.current) setSettings(value);
    } catch (cause) {
      if (mounted.current && request === generation.current) setError(readableError(cause));
    } finally {
      if (request === generation.current) {
        active.current = false;
        if (mounted.current) setBusy(false);
      }
    }
  }, []);

  useEffect(() => {
    mounted.current = true;
    void reload();
    return () => {
      mounted.current = false;
      generation.current++;
      active.current = false;
    };
  }, [reload]);

  const persist = async (operation: () => Promise<Settings>): Promise<boolean> => {
    if (!nativeAvailable || active.current) return false;
    active.current = true;
    const request = ++generation.current;
    setBusy(true);
    setError('');
    try {
      const saved = await operation();
      if (!mounted.current || request !== generation.current) return false;
      setSettings(saved);
      return true;
    } catch (cause) {
      if (mounted.current && request === generation.current) setError(readableError(cause));
      return false;
    } finally {
      if (request === generation.current) {
        active.current = false;
        if (mounted.current) setBusy(false);
      }
    }
  };
  const changeTheme = (theme: Settings['theme']) => persist(() => saveTheme(theme));
  return { settings, busy, error, reload, changeTheme };
}
