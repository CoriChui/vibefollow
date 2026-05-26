// Replies query hooks.
//
// Phase 2 + 3 of the TanStack Query migration. The 10s polling matches the
// previous setInterval cadence on the /replies page.

import { useQuery } from '@tanstack/react-query';
import {
  listReplies,
  getReply,
  type Reply,
  type ReplyIntent,
  type RepliesListResponse,
  type ReplyDetailResponse,
} from '@/lib/replies-client';
import { qk } from '@/lib/query-keys';

const REPLIES_POLL_MS = 10_000;

export interface UseRepliesOptions {
  intent?: ReplyIntent | 'all';
  tone?: 'all' | 'positive' | 'neutral' | 'negative';
  search?: string;
  limit?: number;
  refetchInterval?: number | false;
}

export function useReplies(projectId: string | null, options: UseRepliesOptions = {}) {
  const {
    intent = 'all',
    tone = 'all',
    search = '',
    limit = 50,
    refetchInterval = REPLIES_POLL_MS,
  } = options;
  // Build the filter object passed to the API client. Default values
  // are omitted so the network query string stays clean.
  const apiOpts: { limit: number; intent?: string; tone?: string; search?: string } = { limit };
  if (intent !== 'all') apiOpts.intent = intent;
  if (tone !== 'all') apiOpts.tone = tone;
  if (search.trim().length > 0) apiOpts.search = search.trim();

  return useQuery({
    queryKey: qk.replies(projectId ?? '__no_project__', { intent, tone, search, limit }),
    queryFn: () => {
      if (projectId === null) throw new Error('useReplies called without projectId');
      return listReplies(projectId, apiOpts);
    },
    enabled: projectId !== null,
    refetchInterval,
    refetchIntervalInBackground: false,
  });
}

export function useReply(projectId: string | null, replyId: string | null) {
  return useQuery({
    queryKey: qk.reply(replyId ?? '__no_reply__'),
    queryFn: () => {
      if (projectId === null || replyId === null) {
        throw new Error('useReply called without projectId/replyId');
      }
      return getReply(projectId, replyId);
    },
    enabled: projectId !== null && replyId !== null,
  });
}

export type { Reply, ReplyIntent, RepliesListResponse, ReplyDetailResponse };
