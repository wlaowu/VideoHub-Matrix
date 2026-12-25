import { useCallback, useEffect, useState } from 'react';

export function useTransientMessage() {
  const [feedback, setFeedback] = useState({ text: '', revision: 0 });
  const setMessage = useCallback(
    (text: string) => setFeedback((previous) => ({ text, revision: previous.revision + 1 })),
    [],
  );
  useEffect(() => {
    if (!feedback.text) return;
    const timer = window.setTimeout(
      () =>
        setFeedback((previous) =>
          previous.revision === feedback.revision ? { ...previous, text: '' } : previous,
        ),
      5000,
    );
    return () => window.clearTimeout(timer);
  }, [feedback]);
  return [feedback.text, setMessage] as const;
}
