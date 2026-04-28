// Replies route — lists inbound reply emails for a project.
// Polls every 10 seconds. Tone chip uses three colour variants.
// Full dashboard ships in feature 10; this is the v0 replies feed.
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import { DateTime } from 'luxon';
import { listReplies, type Reply } from '@/lib/replies-client';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';

const ACTIVE_PROJECT_KEY = 'arm.activeProjectId';
const POLL_INTERVAL_MS = 10_000;

type ReplyTone = NonNullable<Reply['tone']>;

/**
 * Returns a Tailwind className string for a given reply tone.
 * positive=green, neutral=gray, negative=red.
 */
export function toneBadgeClass(tone: ReplyTone | null): string {
  switch (tone) {
    case 'positive':
      return 'bg-green-100 text-green-800 border-green-200';
    case 'negative':
      return 'bg-red-100 text-red-800 border-red-200';
    case 'neutral':
    default:
      return 'bg-gray-100 text-gray-600 border-gray-200';
  }
}

function formatReceivedAt(receivedAt: string): string {
  // Use Luxon — never new Date(string)
  return DateTime.fromISO(receivedAt, { zone: 'UTC' }).toFormat('yyyy-MM-dd HH:mm');
}

export function Replies() {
  const projectId = localStorage.getItem(ACTIVE_PROJECT_KEY);
  const [replyList, setReplyList] = useState<Reply[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const pollingRef = useRef<ReturnType<typeof setInterval> | null>(null);

  async function fetchReplies(id: string) {
    try {
      const result = await listReplies(id, { limit: 50 });
      setReplyList(result.data);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load replies');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (!projectId) {
      setLoading(false);
      setError('No active project selected. Go to Projects and select one.');
      return;
    }

    void fetchReplies(projectId);

    pollingRef.current = setInterval(() => {
      void fetchReplies(projectId);
    }, POLL_INTERVAL_MS);

    return () => {
      if (pollingRef.current !== null) {
        clearInterval(pollingRef.current);
      }
    };
  }, [projectId]);

  if (loading) {
    return (
      <div className="min-h-screen bg-gray-50 py-12 px-4 flex items-center justify-center">
        <p className="text-sm text-gray-500">Loading replies…</p>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-gray-50 py-12 px-4">
      <div className="max-w-3xl mx-auto space-y-6">
        <div>
          <h1 className="text-2xl font-semibold text-gray-900">Replies</h1>
          <p className="mt-1 text-sm text-gray-500">
            Inbound replies from tracked users. Refreshes every 10 seconds.
          </p>
        </div>

        {error && (
          <p className="text-sm text-red-600" role="alert">
            {error}
          </p>
        )}

        {!error && replyList.length === 0 && (
          <div className="rounded-lg border border-dashed border-gray-300 p-8 text-center">
            <p className="text-gray-500">No replies yet.</p>
          </div>
        )}

        <ul className="space-y-4">
          {replyList.map((reply) => (
            <li key={reply.id}>
              <Link to={`/projects/replies/${reply.id}`} className="block focus:outline-none">
                <Card className="hover:shadow-md transition-shadow">
                  <CardHeader className="pb-2">
                    <div className="flex items-start justify-between gap-4">
                      <CardTitle className="text-base leading-snug">
                        {reply.subject ?? reply.fromEmail}
                      </CardTitle>
                      {reply.tone !== null && (
                        <Badge className={toneBadgeClass(reply.tone)}>{reply.tone}</Badge>
                      )}
                    </div>
                  </CardHeader>
                  <CardContent className="pt-0">
                    <p className="text-sm text-gray-600 line-clamp-2">
                      {reply.bodyText.slice(0, 200)}
                      {reply.bodyText.length > 200 ? '…' : ''}
                    </p>
                    <p className="mt-2 text-xs text-gray-400">
                      {formatReceivedAt(reply.receivedAt)} · {reply.fromEmail}
                    </p>
                  </CardContent>
                </Card>
              </Link>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
