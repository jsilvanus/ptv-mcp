import { useEffect, useState } from 'react';
import { apiFetch } from '../api/client';
import type { MembershipRole, MyTasks } from '../api/types';
import { roleAtLeast } from '../auth/roles';

export interface TaskCounts {
  /** Review items waiting for the user; null when unknown. */
  reviews: number | null;
  /** Proposals waiting for the user's sign-off or handling. */
  proposals: number | null;
}

const NO_COUNTS: TaskCounts = { reviews: null, proposals: null };

interface Loaded {
  tenantId: string;
  counts: TaskCounts;
}

/**
 * Badge numbers for the menus. Only contributors and above have tasks, and a
 * failed request shows no number rather than a wrong one. The pathname is a
 * dependency so the numbers refresh after the user acts on a page; until then
 * the last numbers for the same tenant stay. Counts of another tenant are never shown.
 */
export function useTaskCounts(
  tenantId: string | null,
  role: MembershipRole | undefined,
  pathname: string,
): TaskCounts {
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const canSee = roleAtLeast(role, 'contributor');

  useEffect(() => {
    if (!tenantId || !canSee) {
      return;
    }
    let stale = false;
    apiFetch<MyTasks>(`/tenants/${tenantId}/my-tasks?environment=production`)
      .then((tasks) => {
        if (stale) return;
        const proposalIds = new Set([
          ...tasks.proposalsAwaitingMySignOff.map((p) => p.id),
          ...tasks.changesToHandle.map((p) => p.id),
        ]);
        setLoaded({
          tenantId,
          counts: { reviews: tasks.reviewItems.length, proposals: proposalIds.size },
        });
      })
      .catch(() => {
        if (!stale) setLoaded({ tenantId, counts: NO_COUNTS });
      });
    return () => {
      stale = true;
    };
  }, [tenantId, canSee, pathname]);

  return tenantId && canSee && loaded?.tenantId === tenantId ? loaded.counts : NO_COUNTS;
}
