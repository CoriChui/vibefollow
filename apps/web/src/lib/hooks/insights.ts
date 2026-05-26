// Insights query hook (dashboard's "What the AI flagged" feed).

import { useQuery } from '@tanstack/react-query';
import { listInsights, type Insight } from '@/lib/insights-client';
import { qk } from '@/lib/query-keys';

export function useInsights(projectId: string | null) {
  return useQuery({
    queryKey: qk.insights(projectId ?? '__no_project__'),
    queryFn: () => {
      if (projectId === null) throw new Error('useInsights called without projectId');
      return listInsights(projectId);
    },
    enabled: projectId !== null,
  });
}

export type { Insight };
