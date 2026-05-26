// Tracked-users query hook.

import { useQuery } from '@tanstack/react-query';
import { listTrackedUsers, type TrackedUser } from '@/lib/users-client';
import type { LifecycleStage } from '@ai-revenue-manager/shared';
import { qk } from '@/lib/query-keys';

export interface UseTrackedUsersOptions {
  stage?: LifecycleStage;
  audience?: string;
  offset?: number;
  limit?: number;
}

export function useTrackedUsers(projectId: string | null, options: UseTrackedUsersOptions = {}) {
  const { stage, audience, offset = 0, limit } = options;
  return useQuery({
    queryKey: qk.trackedUsers(projectId ?? '__no_project__', { stage, audience, offset, limit }),
    queryFn: () => {
      if (projectId === null) throw new Error('useTrackedUsers called without projectId');
      return listTrackedUsers(projectId, {
        lifecycleStage: stage,
        audienceId: audience,
        offset,
        limit,
      });
    },
    enabled: projectId !== null,
  });
}

export type { TrackedUser };
