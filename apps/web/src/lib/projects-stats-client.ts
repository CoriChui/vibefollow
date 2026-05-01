import { listDrafts } from './drafts-client';
import { listReplies } from './replies-client';
import { getMonthlyUsage } from './usage-client';

export interface ProjectStats {
  pendingDrafts: number | null;
  repliesWaiting: number | null;
  sentThisMonth: number | null;
  replyRatePct: number | null;
}

export async function fetchProjectStats(projectId: string): Promise<ProjectStats> {
  const [drafts, replies, usage] = await Promise.allSettled([
    listDrafts(projectId, { status: 'pending', limit: 1 }),
    listReplies(projectId, { limit: 1 }),
    getMonthlyUsage(projectId),
  ]);

  const sentThisMonth = usage.status === 'fulfilled' ? usage.value.emailsSent : null;

  const repliesReceived = usage.status === 'fulfilled' ? usage.value.repliesReceived : null;

  let replyRatePct: number | null = null;
  if (sentThisMonth !== null && repliesReceived !== null && sentThisMonth > 0) {
    replyRatePct = Math.round((repliesReceived / sentThisMonth) * 1000) / 10;
  }

  return {
    pendingDrafts: drafts.status === 'fulfilled' ? drafts.value.meta.pagination.total : null,
    repliesWaiting: replies.status === 'fulfilled' ? replies.value.meta.pagination.total : null,
    sentThisMonth,
    replyRatePct,
  };
}
