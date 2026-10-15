import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * Runs an asynchronous operation and returns loading, error, and data states.
 * @param fn Asynchronous function
 */
export function useAsync<T>(
  fn: () => Promise<T>
): { data: T | null; loading: boolean; error: Error | null; run: () => void } {
  const [data, setData] = useState<T | null>(null);
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<Error | null>(null);

  const fnRef = useRef(fn);
  useEffect(() => {
    fnRef.current = fn;
  });

  const run = useCallback(() => {
    let isCurrent = true;
    setLoading(true);
    setError(null);

    fnRef.current()
      .then((result) => {
        if (isCurrent) {
          setData(result);
          setLoading(false);
        }
      })
      .catch((err: unknown) => {
        if (isCurrent) {
          setError(err instanceof Error ? err : new Error(String(err)));
          setLoading(false);
        }
      });

    return () => {
      isCurrent = false;
    };
  }, []);

  useEffect(() => {
    // The initial run intentionally starts from an effect so the hook stays client-only.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    const cleanup = run();
    return () => {
      if (typeof cleanup === 'function') {
        cleanup();
      }
    };
  }, [run]);

  return { data, loading, error, run };
}
