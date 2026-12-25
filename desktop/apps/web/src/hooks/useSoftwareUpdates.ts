import { createContext, useContext, useEffect, useRef, useState } from 'react';
import type { UpdateAction, UpdateStatus } from '../../../../contracts/updates';
import type { PublisherSnapshot } from '../../../../contracts/publisher';
import { softwareUpdate } from '../api/updates';
import { nativeAvailable } from '../api/settings';

const statusUnavailable = '软件更新状态暂不可用，可稍后重试。';
const sixHours = 6 * 60 * 60 * 1000;

function development(status: UpdateStatus | null) {
  return status?.phase === 'development' || status?.admission === 'development';
}

export function useSoftwareUpdates(
  account: PublisherSnapshot['account'] | null,
  unsafeRestart: boolean,
  startupRecovery: boolean,
) {
  const [status, setStatus] = useState<UpdateStatus | null>(null);
  const [error, setError] = useState('');
  const [action, setAction] = useState<UpdateAction | null>(null);
  const [lastAction, setLastAction] = useState<UpdateAction | null>(null);
  const [deferred, setDeferred] = useState<string | null>(null);
  const mounted = useRef(false);
  const operation = useRef<UpdateAction | null>(null);
  const generation = useRef(0);
  const nextAutomatic = useRef(0);
  const current = useRef<UpdateStatus | null>(null);
  const restartBlocked = useRef(unsafeRestart);
  restartBlocked.current = unsafeRestart;
  // YouTube updates belong to the installation, including while logging in or switching users.
  const youtube = startupRecovery || account?.workspace_provider === 'youtube';
  const authorized = !youtube && account?.online === true && account.access?.canStart === true;
  const identity = youtube
    ? 'youtube'
    : account?.logged_in
      ? JSON.stringify([account.profile_key, account.session_scope, authorized])
      : '';
  const identityRef = useRef(identity);
  identityRef.current = identity;
  const responseIdentity = useRef('');

  function accept(value: UpdateStatus) {
    const previous = current.current;
    // Only an affirmative new version verdict can lift an established requirement.
    if (
      youtube &&
      previous?.admission === 'required' &&
      value.admission !== 'required' &&
      !(value.admission === 'allowed' && ['latest', 'updated', 'available'].includes(value.phase))
    ) {
      value = {
        ...value,
        admission: 'required',
        target_version: value.target_version ?? previous.target_version,
      };
    }
    responseIdentity.current = identity;
    if (JSON.stringify(previous) !== JSON.stringify(value)) {
      current.current = value;
      setStatus(value);
    }
  }

  const run = async (next: UpdateAction) => {
    if (!nativeAvailable || identity !== identityRef.current || !mounted.current) return;
    if (operation.current && (next !== 'cancel' || operation.current === 'cancel')) return;
    if (youtube && next !== 'status') {
      if (!current.current || development(current.current)) return;
      if (
        next === 'install' &&
        (restartBlocked.current ||
          current.current.phase !== 'ready' ||
          current.current.target_version !== status?.target_version ||
          current.current.admission !== status?.admission)
      )
        return;
    }
    const request = ++generation.current;
    const valid = () =>
      mounted.current && request === generation.current && identity === identityRef.current;
    operation.current = next;
    if (next === 'check' || next === 'download') setDeferred(null);
    setAction(next);
    setLastAction(next);
    setError('');
    try {
      const result = await softwareUpdate(next);
      if (valid()) accept(result);
    } catch {
      if (valid()) setError('更新操作未完成，请检查网络后重试。');
    } finally {
      if (valid()) {
        // The native six-hour cooldown starts when verification completes.
        if (youtube && next !== 'status') nextAutomatic.current = Date.now() + sixHours;
        // Discard a progress sample taken before this action finished.
        generation.current++;
        operation.current = null;
        setAction(null);
      }
    }
  };
  const runRef = useRef(run);
  runRef.current = run;

  useEffect(() => {
    mounted.current = true;
    generation.current++;
    operation.current = null;
    current.current = null;
    responseIdentity.current = '';
    setLastAction(null);
    setStatus(null);
    setAction(null);
    setDeferred(null);
    setError('');
    let polling = false;
    nextAutomatic.current = 0;
    const automatic = () => {
      const value = current.current;
      if (!value || development(value) || operation.current) return;
      if (youtube) {
        if (
          Date.now() < nextAutomatic.current ||
          !['idle', 'latest', 'updated', 'available', 'failed', 'cancelled'].includes(value.phase)
        )
          return;
      } else {
        if (!authorized || !['pending', 'allowed'].includes(value.admission)) return;
        if (
          value.admission === 'allowed' &&
          value.last_checked !== null &&
          Date.now() / 1000 - value.last_checked < 1800
        )
          return;
      }
      void runRef.current('automatic');
    };
    const refresh = async () => {
      if (!identity || !nativeAvailable || polling || development(current.current)) return;
      polling = true;
      const request = generation.current;
      const valid = () =>
        mounted.current && request === generation.current && identity === identityRef.current;
      try {
        const value = await softwareUpdate('status');
        if (valid()) {
          accept(value);
          // A successful poll only resolves read errors, not failed user actions.
          setError((previous) => (previous === statusUnavailable ? '' : previous));
          automatic();
        }
      } catch {
        if (valid()) setError(statusUnavailable);
      } finally {
        polling = false;
      }
    };
    void refresh();
    const poll = window.setInterval(() => void refresh(), 2_000);
    const foreground = () => {
      if (document.visibilityState === 'visible') void refresh();
    };
    document.addEventListener('visibilitychange', foreground);
    return () => {
      mounted.current = false;
      generation.current++;
      window.clearInterval(poll);
      document.removeEventListener('visibilitychange', foreground);
    };
  }, [authorized, identity, youtube]);
  const visible = responseIdentity.current === identity ? status : null;
  return {
    status: visible,
    error,
    busy: action !== null,
    action,
    lastAction,
    run,
    disabled: development(visible),
    unsafeRestart,
    deferred: visible?.phase === 'available' && !!deferred && deferred === visible.target_version,
    defer: () => setDeferred(visible?.target_version ?? null),
  };
}

export type SoftwareUpdates = ReturnType<typeof useSoftwareUpdates>;
export const SoftwareUpdateContext = createContext<SoftwareUpdates | null>(null);
export const useSoftwareUpdateContext = () => useContext(SoftwareUpdateContext);
