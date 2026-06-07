// Import-status poll for the onboarding reveal. Polls every 2s while the
// async import is queued/running; stops on ready/failed/none.
import { useQuery } from '@tanstack/react-query';
import { fetchImportStatus, type ImportStatus } from '@/lib/onboarding-client';
import { qk } from '@/lib/query-keys';

export function useImportStatus(projectId: string | null) {
  return useQuery({
    queryKey: qk.importStatus(projectId ?? '__no_project__'),
    queryFn: () => {
      if (projectId === null) throw new Error('useImportStatus called without projectId');
      return fetchImportStatus(projectId);
    },
    enabled: projectId !== null,
    refetchInterval: (query) => {
      const data = query.state.data as ImportStatus | undefined;
      if (!data) return 2000;
      return data.status === 'queued' || data.status === 'running' ? 2000 : false;
    },
  });
}
