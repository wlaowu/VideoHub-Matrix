import { useCallback, useEffect, useRef, useState } from 'react';
import type { PublisherSnapshot } from '../../../../contracts/publisher';
import { publisherApi, publisherError, SnapshotFormatError } from '../api/publisher';
import { nativeAvailable } from '../api/settings';

export type OperationResult<T> = { ok: true; value: T } | { ok: false };
export function usePublisher() {
  const [snapshot, setSnapshot] = useState<PublisherSnapshot | null>(null);
  const [busy, setBusy] = useState(false);
  const [canNavigateWhileBusy, setCanNavigateWhileBusy] = useState(false);
  const [error, setError] = useState('');
  const [readFailure, setReadFailure] = useState({ message: '', format: false });
  const readError = readFailure.message;
  const [backgroundWork, setBackgroundWork] = useState<PublisherSnapshot['background_work']>();
  const accept = useCallback((value: PublisherSnapshot) => {
    setSnapshot(value);
    setBackgroundWork(value.background_work);
    setReadFailure({ message: '', format: false });
  }, []);
  const reject = useCallback((cause: unknown) => {
    // Retain the last known guard on transport failure or invalid control flags.
    if (cause instanceof SnapshotFormatError && cause.work) setBackgroundWork(cause.work);
    setReadFailure({
      message: publisherError(cause),
      format: cause instanceof SnapshotFormatError,
    });
  }, []);
  const mounted = useRef(false);
  const generation = useRef(0);
  const active = useRef(false);
  const polling = useRef<number | null>(null);
  const resumed = useRef(false);
  const countdown = useRef(false);
  const perform = useCallback(
    async <T>(
      operation: () => Promise<T>,
      reportError: (message: string) => void = setError,
      expectedScope?: string,
      options?: { allowNavigation?: boolean },
    ): Promise<OperationResult<T>> => {
      if (!nativeAvailable || active.current) return { ok: false };
      const request = ++generation.current;
      active.current = true;
      setBusy(true);
      setCanNavigateWhileBusy(options?.allowNavigation ?? false);
      setError('');
      let result: OperationResult<T> = { ok: false };
      let sameScope = expectedScope === undefined;
      let scopedError: string | undefined;
      try {
        result = { ok: true, value: await operation() };
      } catch (cause) {
        // An operation with its own dialog reports once through its caller.
        if (expectedScope !== undefined) scopedError = publisherError(cause);
        else if (mounted.current && request === generation.current)
          reportError(publisherError(cause));
      }
      try {
        const value = await publisherApi.snapshot();
        sameScope = expectedScope === undefined || value.account.session_scope === expectedScope;
        if (mounted.current && request === generation.current) {
          countdown.current = value.automation?.batch?.state === 'countdown';
          accept(value);
        }
      } catch (cause) {
        if (mounted.current && request === generation.current) {
          // Keep the mounted form and its draft when a snapshot read fails.
          reject(cause);
        }
      } finally {
        if (request === generation.current) {
          active.current = false;
          if (mounted.current) {
            setBusy(false);
            setCanNavigateWhileBusy(false);
          }
        }
      }
      if (scopedError && sameScope && mounted.current && request === generation.current)
        reportError(scopedError);
      return mounted.current && request === generation.current && sameScope
        ? result
        : { ok: false };
    },
    [accept, reject],
  );
  useEffect(() => {
    mounted.current = true;
    const poll = async () => {
      if (!nativeAvailable || active.current || polling.current !== null) return;
      const request = ++generation.current;
      polling.current = request;
      try {
        let value = await publisherApi.snapshot();
        if (!mounted.current || request !== generation.current) return;
        if (value.account.has_saved_session && !value.account.logged_in && !resumed.current) {
          resumed.current = true;
          setBusy(true);
          try {
            await publisherApi.refresh();
          } catch (cause) {
            if (mounted.current && request === generation.current) setError(publisherError(cause));
          }
          value = await publisherApi.snapshot();
        }
        if (mounted.current && request === generation.current) {
          countdown.current = value.automation?.batch?.state === 'countdown';
          accept(value);
        }
      } catch (cause) {
        if (mounted.current && request === generation.current) {
          // Only an explicit signed-out snapshot changes the authentication view.
          reject(cause);
        }
      } finally {
        if (polling.current === request) polling.current = null;
        if (request === generation.current && mounted.current) setBusy(false);
      }
    };
    void poll();
    let lastPoll = performance.now();
    const timer = window.setInterval(() => {
      const current = performance.now();
      if (!countdown.current && current - lastPoll < 2000) return;
      lastPoll = current;
      void poll();
    }, 500);
    return () => {
      mounted.current = false;
      generation.current++;
      active.current = false;
      polling.current = null;
      window.clearInterval(timer);
    };
  }, [accept, reject]);
  const dismissError = useCallback(() => setError(''), []);
  return {
    snapshot,
    backgroundWork,
    busy,
    canNavigateWhileBusy,
    error: error || (!snapshot ? readError : ''),
    readError,
    readFormatError: readFailure.format,
    perform,
    dismissError,
  };
}
export type PublisherState = ReturnType<typeof usePublisher>;
