import { useParams } from 'react-router';
import { RevealStep } from '@/components/onboarding/reveal-step';

export function OnboardingReveal() {
  const params = useParams<{ projectId?: string }>();
  const projectId = params.projectId ?? localStorage.getItem('arm.activeProjectId') ?? '';
  if (!projectId) return null;
  return <RevealStep projectId={projectId} />;
}
