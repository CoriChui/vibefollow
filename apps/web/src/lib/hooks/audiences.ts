// Audiences query + mutation hooks.

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  listAudiences,
  saveAudience,
  deleteAudience,
  type Audience,
  type SaveAudienceBody,
} from '@/lib/api/audiences';
import { qk } from '@/lib/query-keys';

export function useAudiences(projectId: string | null) {
  return useQuery({
    queryKey: qk.audiences(projectId ?? '__no_project__'),
    queryFn: () => {
      if (projectId === null) throw new Error('useAudiences called without projectId');
      return listAudiences(projectId);
    },
    enabled: projectId !== null,
  });
}

export function useSaveAudience(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: SaveAudienceBody) => saveAudience(projectId, body),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: qk.audiences(projectId) });
    },
  });
}

export function useDeleteAudience(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (audienceId: string) => deleteAudience(projectId, audienceId),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: qk.audiences(projectId) });
    },
  });
}

export type { Audience };
