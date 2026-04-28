// ReplyDetail route — shows a single inbound reply with its linked draft excerpt.
import { useEffect, useState } from 'react';
import { useParams, Link } from 'react-router';
import { DateTime } from 'luxon';
import { getReply, type Reply, type DraftExcerpt } from '@/lib/replies-client';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { toneBadgeClass } from './replies';

const ACTIVE_PROJECT_KEY = 'arm.activeProjectId';

function formatDate(iso: string): string {
  return DateTime.fromISO(iso, { zone: 'UTC' }).toFormat('yyyy-MM-dd HH:mm');
}

export function ReplyDetail() {
  const { id } = useParams<{ id: string }>();
  const projectId = localStorage.getItem(ACTIVE_PROJECT_KEY);

  const [reply, setReply] = useState<Reply | null>(null);
  const [draftExcerpt, setDraftExcerpt] = useState<DraftExcerpt | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!projectId || !id) {
      setLoading(false);
      setError('Missing project or reply ID.');
      return;
    }

    void (async () => {
      try {
        const result = await getReply(projectId, id);
        setReply(result.reply);
        setDraftExcerpt(result.draftExcerpt);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to load reply');
      } finally {
        setLoading(false);
      }
    })();
  }, [projectId, id]);

  if (loading) {
    return (
      <div className="min-h-screen bg-gray-50 py-12 px-4 flex items-center justify-center">
        <p className="text-sm text-gray-500">Loading reply…</p>
      </div>
    );
  }

  if (error || !reply) {
    return (
      <div className="min-h-screen bg-gray-50 py-12 px-4">
        <div className="max-w-3xl mx-auto">
          <p className="text-sm text-red-600" role="alert">
            {error ?? 'Reply not found.'}
          </p>
          <Link
            to="/projects/replies"
            className="mt-4 inline-block text-sm text-blue-600 underline"
          >
            Back to Replies
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-gray-50 py-12 px-4">
      <div className="max-w-3xl mx-auto space-y-6">
        <div className="flex items-center justify-between">
          <Link to="/projects/replies" className="text-sm text-blue-600 underline">
            ← Back to Replies
          </Link>
        </div>

        {/* Reply card */}
        <Card>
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
          <CardContent className="space-y-3">
            <div className="text-xs text-gray-400">
              <span>From: {reply.fromEmail}</span>
              {' · '}
              <span>Received: {formatDate(reply.receivedAt)}</span>
            </div>
            <p className="text-sm text-gray-800 whitespace-pre-wrap">{reply.bodyText}</p>
            {reply.toneReasoning && (
              <div className="rounded-md bg-gray-50 border border-gray-200 p-3">
                <p className="text-xs font-medium text-gray-500 mb-1">Tone reasoning</p>
                <p className="text-sm text-gray-600">{reply.toneReasoning}</p>
              </div>
            )}
          </CardContent>
        </Card>

        {/* Draft excerpt */}
        {draftExcerpt !== null ? (
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm text-gray-500">In reply to draft</CardTitle>
            </CardHeader>
            <CardContent className="space-y-1">
              {draftExcerpt.subject !== null && (
                <p className="text-sm font-medium text-gray-800">{draftExcerpt.subject}</p>
              )}
              <p className="text-sm text-gray-600">{draftExcerpt.bodyExcerpt}</p>
            </CardContent>
          </Card>
        ) : (
          <p className="text-sm text-gray-400">No linked draft found for this reply.</p>
        )}
      </div>
    </div>
  );
}
