// Starter-emails query/mutation hooks for the onboarding reveal surface.
//
// useStarterEmails: polls every 2s while any row is `pending`, stops once all
// rows have resolved (status !== 'pending'). Disabled when projectId is null.
//
// useSendStarterSample: fires POST .../onboarding/send-sample for a given
// moment; disabled (throws) when projectId is null.

import { useMutation, useQuery } from '@tanstack/react-query';
import {
  getStarterEmails,
  sendStarterSample,
  type StarterEmail,
  type StarterMoment,
} from '@/lib/starter-emails-client';
import { qk } from '@/lib/query-keys';

export function useStarterEmails(projectId: string | null) {
  return useQuery({
    queryKey: qk.starterEmails(projectId ?? '__no_project__'),
    queryFn: () => {
      if (projectId === null) throw new Error('useStarterEmails called without projectId');
      return getStarterEmails(projectId);
    },
    enabled: projectId !== null,
    refetchInterval: (query) => {
      const data = query.state.data as StarterEmail[] | undefined;
      if (!data || data.length === 0) return 2000;
      return data.some((r: StarterEmail) => r.status === 'pending') ? 2000 : false;
    },
  });
}

export function useSendStarterSample(projectId: string | null) {
  return useMutation({
    mutationFn: (moment: StarterMoment) => {
      if (projectId === null) throw new Error('useSendStarterSample called without projectId');
      return sendStarterSample(projectId, moment);
    },
  });
}
