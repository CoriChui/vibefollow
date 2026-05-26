// Settings query/mutation hooks.
//
// Phase 1 ships the read query only — the Settings page itself migrates in
// Phase 6 (mutations: updateSettings, uploadAvatar, removeAvatar, sendTestEmail).

import { useQuery } from '@tanstack/react-query';
import { getSettings, type ProjectSettings } from '@/lib/settings-client';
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

export type { ProjectSettings };
