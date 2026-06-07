// Poll for the active brand profile during onboarding reveal.
// Stops polling once `active` is non-null (profile has been captured).
// On request error: treat as not-yet-present and keep polling (React Query
// retry defaults apply — the component surface handles the terminal state).
import { useQuery } from '@tanstack/react-query';
import { getBrandProfile } from '@/lib/brand-profile-client';
import { qk } from '@/lib/query-keys';

export function useBrandProfileOnce(projectId: string | null) {
  return useQuery({
    queryKey: qk.brandProfile(projectId ?? '__no_project__'),
    queryFn: () => {
      if (projectId === null) throw new Error('useBrandProfileOnce called without projectId');
      return getBrandProfile(projectId);
    },
    enabled: projectId !== null,
    refetchInterval: (query) => {
      const data = query.state.data;
      if (!data) return 2000;
      return data.active == null ? 2000 : false;
    },
  });
}
