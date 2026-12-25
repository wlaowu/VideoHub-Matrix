import { useCallback, useEffect, useRef, useState } from 'react';
import { publisherApi, publisherError } from '../api/publisher';

export function useJobPreview(
  id: string,
  coverPath: string,
  initial: 'cover' | 'reference' = 'cover',
) {
  const [image, setImage] = useState<string | null>(null);
  const [kind, setKind] = useState(initial);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const generation = useRef(0);
  const show = useCallback(
    async (next: 'cover' | 'reference') => {
      const request = ++generation.current;
      setError('');
      setImage(null);
      setKind(next);
      setLoading(true);
      try {
        const data = await publisherApi.preview(id, next);
        if (request === generation.current) {
          setImage(data);
          setKind(next);
        }
      } catch (cause) {
        if (request === generation.current) {
          setImage(null);
          setError(publisherError(cause));
        }
      } finally {
        if (request === generation.current) setLoading(false);
      }
    },
    [id],
  );
  useEffect(() => {
    if (coverPath) void show(initial);
    else {
      setImage(null);
      setError('');
      setKind(initial);
      setLoading(false);
    }
    return () => {
      generation.current++;
    };
  }, [show, coverPath, initial]);
  return { image, kind, error, loading, show };
}
