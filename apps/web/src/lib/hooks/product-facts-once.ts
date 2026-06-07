// Poll for product facts during onboarding reveal.
// Stops polling once facts are present OR the import has reached a terminal
// failure state ('failed' | 'none') — both mean no facts are coming.
import { useQuery } from '@tanstack/react-query';
import { fetchProductFacts } from '@/lib/onboarding-client';
import { qk } from '@/lib/query-keys';
import type { ImportStatus } from '@/lib/onboarding-client';

export function useProductFactsOnce(
  projectId: string | null,
  importStatus: ImportStatus['status'] | undefined,
) {
  return useQuery({
    queryKey: qk.productFacts(projectId ?? '__no_project__'),
    queryFn: () => {
      if (projectId === null) throw new Error('useProductFactsOnce called without projectId');
      return fetchProductFacts(projectId);
    },
    enabled: projectId !== null,
    refetchInterval: (query) => {
      const data = query.state.data;
      // Stop when facts have arrived
      if (data != null) return false;
      // Stop when import will never produce facts
      if (importStatus === 'failed' || importStatus === 'none') return false;
      return 2000;
    },
  });
}
