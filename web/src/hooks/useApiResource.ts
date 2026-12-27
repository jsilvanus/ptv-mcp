import { useCallback, useEffect, useState } from 'react';
import { ApiError, apiFetch, errorMessage } from '../api/client';

/** One fetch's outcome: the data, or the HTTP status (when there was one) and a message. */
export type ResourceOutcome<T> =
  { ok: true; data: T } | { ok: false; status: number | null; error: string };

export interface ApiResource<T> {
  /** The outcome for the current `path`; null while it loads or when `path` is null. */
  result: ResourceOutcome<T> | null;
  /** Fetches `path` again and replaces the outcome. */
  reload(): Promise<void>;
}

/**
 * One GET for a page. A response for a path that is no longer current is
 * dropped, so after a tenant, id or environment change the old data never
 * shows. Each resource fails on its own: a failed request does not touch the
 * other resources on the page.
 */
export function useApiResource<T>(path: string | null, fallback: string): ApiResource<T> {
  const [state, setState] = useState<{ path: string; outcome: ResourceOutcome<T> } | null>(null);

  const fetchOutcome = useCallback(
    async (target: string): Promise<ResourceOutcome<T>> => {
      try {
        return { ok: true, data: await apiFetch<T>(target) };
      } catch (err) {
        return {
          ok: false,
          status: err instanceof ApiError ? err.status : null,
          error: errorMessage(err, fallback),
        };
      }
    },
    [fallback],
  );

  useEffect(() => {
    if (!path) return;
    let stale = false;
    void fetchOutcome(path).then((outcome) => {
      if (!stale) setState({ path, outcome });
    });
    return () => {
      stale = true;
    };
  }, [path, fetchOutcome]);

  const reload = useCallback(async (): Promise<void> => {
    if (!path) return;
    const outcome = await fetchOutcome(path);
    setState({ path, outcome });
  }, [path, fetchOutcome]);

  return { result: path && state?.path === path ? state.outcome : null, reload };
}
