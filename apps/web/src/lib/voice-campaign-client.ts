/**
 * Voice-campaign HTTP client. Wraps the two backend endpoints:
 *   - POST /api/projects/:id/voice-campaigns/parse  (transcript → proposal)
 *   - POST /api/projects/:id/voice-campaigns        (proposal → sequence + drafts)
 *
 * The transcription endpoint (/api/chat/transcribe) is consumed
 * inline by the VoiceCapture component since it uses SSE streaming
 * with a different shape from the standard envelope.
 */

import { parseWebEnv } from './env';

function getApiUrl(): string {
  try {
    return parseWebEnv(import.meta.env).VITE_API_URL;
  } catch {
    const raw = (import.meta.env as Record<string, string | undefined>).VITE_API_URL;
    return raw ?? '';
  }
}

const API = getApiUrl();

export interface VoiceCampaignStep {
  stepNumber: number;
  delayHours: number;
  subject: string;
  body: string;
}

export interface VoiceCampaignProposal {
  audience: {
    matchExisting?: { audienceId: string; name: string };
    newCriteria?: { name: string; filterExpression: string };
    estimatedSize: number;
  };
  sequence: { name: string; steps: VoiceCampaignStep[] };
  oneShotInferred: boolean;
  confidence: number;
  reasoning: string;
}

export interface VoiceCampaignFireResult {
  sequenceId: string;
  audienceId: string;
  status: 'created' | 'fired';
  draftsCreated: number;
  firstSendEarliest: string | null;
  note: string;
}

async function envelope<T>(res: Response): Promise<T> {
  if (!res.ok) {
    let body: unknown;
    try {
      body = await res.json();
    } catch {
      throw new Error(`HTTP ${res.status}`);
    }
    const errBody = body as { errors?: Array<{ code: string; message: string }> };
    if (errBody?.errors?.length) throw new Error(errBody.errors[0].message);
    throw new Error(`HTTP ${res.status}`);
  }
  const wrapped = (await res.json()) as { data: T };
  return wrapped.data;
}

export async function parseVoiceCampaign(
  projectId: string,
  transcript: string,
): Promise<VoiceCampaignProposal> {
  const res = await fetch(`${API}/projects/${projectId}/voice-campaigns/parse`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ transcript }),
  });
  return envelope<VoiceCampaignProposal>(res);
}

export interface FireVoiceCampaignInput {
  sequenceName: string;
  audience: { audienceId?: string; audienceName?: string };
  steps: VoiceCampaignStep[];
  oneShot: boolean;
  transcript: string;
  reasoning: string;
  confidencePercent: number;
}

export async function fireVoiceCampaign(
  projectId: string,
  input: FireVoiceCampaignInput,
): Promise<VoiceCampaignFireResult> {
  const res = await fetch(`${API}/projects/${projectId}/voice-campaigns`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
  return envelope<VoiceCampaignFireResult>(res);
}
