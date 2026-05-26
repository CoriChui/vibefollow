// Settings query + mutation hooks.

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  getSettings,
  updateSettings,
  uploadAvatar,
  removeAvatar,
  sendTestEmail,
  type ProjectSettings,
  type UpdateSettingsDto,
} from '@/lib/settings-client';
import { qk } from '@/lib/query-keys';

export function useSettings(projectId: string | null) {
  return useQuery({
    queryKey: qk.settings(projectId ?? '__no_project__'),
    queryFn: () => {
      if (projectId === null) throw new Error('useSettings called without projectId');
      return getSettings(projectId);
    },
    enabled: projectId !== null,
  });
}

export function useUpdateSettings(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (dto: UpdateSettingsDto) => updateSettings(projectId, dto),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: qk.settings(projectId) });
      // autoSendEnabled drives the queue's autopilot banner — refresh
      // the queue's drafts so the banner copy reconciles.
      void qc.invalidateQueries({ queryKey: qk.drafts(projectId) });
    },
  });
}

export function useUploadAvatar(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (file: File) => uploadAvatar(projectId, file),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: qk.settings(projectId) });
    },
  });
}

export function useRemoveAvatar(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => removeAvatar(projectId),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: qk.settings(projectId) });
    },
  });
}

export function useSendTestEmail(projectId: string) {
  return useMutation({
    mutationFn: () => sendTestEmail(projectId),
    // No invalidation — test emails don't change persistent state.
  });
}

export type { ProjectSettings, UpdateSettingsDto };
