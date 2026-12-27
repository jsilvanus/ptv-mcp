import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError, apiFetch, errorMessage } from '../api/client';

/**
 * One fetch's outcome. `reloadError` is set when a reload of the same path
 * failed: the data stays on screen and the error is shown above it.
 */
export type ResourceOutcome<T> =
  { ok: true; data: T; reloadError?: string } | { ok: false; status: number | null; error: string };

export interface ApiResource<T> {
  /** The outcome for the current `path`; null while it loads or when `path` is null. */
  result: ResourceOutcome<T> | null;
  /** Fetches `path` again. Its result replaces the outcome only while `path` is still current. */
  reload(): Promise<void>;
}

/**
 * One GET for a page. Every load (the path changing or a reload) gets a
 * number, and only the newest load may write: an older response, for the
 * same path or another one, is dropped. So after a tenant, id or environment
 * change the old data never shows, and a slow reload cannot overwrite the
 * page the user has moved to. Each resource fails on its own.
 */
export function useApiResource<T>(path: string | null, fallback: string): ApiResource<T> {
  const [state, setState] = useState<{ path: string; outcome: ResourceOutcome<T> } | null>(null);
  const latest = useRef(0);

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

  const load = useCallback(
    async (target: string): Promise<void> => {
      const id = ++latest.current;
      const outcome = await fetchOutcome(target);
      if (id !== latest.current) return;
      setState((prev) => {
        // A failed reload of the path on screen keeps its data and shows the error.
        if (!outcome.ok && prev?.path === target && prev.outcome.ok) {
          return {
            path: target,
            outcome: { ok: true, data: prev.outcome.data, reloadError: outcome.error },
          };
        }
        return { path: target, outcome };
      });
    },
    [fetchOutcome],
  );

  useEffect(() => {
    if (!path) return;
    void load(path);
  }, [path, load]);

  const reload = useCallback(async (): Promise<void> => {
    if (!path) return;
    await load(path);
  }, [path, load]);

  return { result: path && state?.path === path ? state.outcome : null, reload };
}
