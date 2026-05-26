// Email-domain query hook.
//
// Phase 1 ships the read query only — domain mutations (register, recheck,
// revalidate) migrate alongside the onboarding flow in Phase 5.

import { useQuery } from '@tanstack/react-query';
import { get as getEmailDomain, type EmailDomain } from '@/lib/email-domain-client';
import { qk } from '@/lib/query-keys';

export function useEmailDomain(projectId: string | null) {
  return useQuery({
    queryKey: qk.emailDomain(projectId ?? '__no_project__'),
    queryFn: () => {
      if (projectId === null) throw new Error('useEmailDomain called without projectId');
      return getEmailDomain(projectId);
    },
    enabled: projectId !== null,
  });
}

export type { EmailDomain };
