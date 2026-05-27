import { useEffect, useRef } from 'react';
import { cn } from '@/lib/utils';
import type { ChatMessage, ToolCall } from '@/hooks/useChatStream';
import { ToolCallCard } from './ToolCallCard';
import { MarkdownText } from './MarkdownText';
import { useActiveAssistantName } from '@/lib/hooks/active-assistant-name';

interface MessageListProps {
  messages: ChatMessage[];
}

function UserBubble({ message }: { message: ChatMessage }) {
  return (
    <div className="flex justify-end">
      <div
        className="max-w-[80%] rounded-[14px] bg-charcoal text-cream px-4 py-2.5 text-[14px] leading-[1.55] whitespace-pre-wrap"
        role="article"
        aria-label="Your message"
      >
        {message.text}
      </div>
    </div>
  );
}

/**
 * Tools whose RESULT is the user-facing deliverable (not just a step toward
 * the assistant's prose answer). For these, the rich `ToolCallCard` stays
 * visible alongside the streaming text so the founder can see the actual
 * thing they're meant to evaluate.
 *
 * Currently only `af_propose_template_patch` falls here — its result is
 * two iframes the founder has to see to decide on the change. Every other
 * tool is a step the agent uses to produce its answer; the prose covers
 * what happened and an ephemeral chip would just flash and disappear faster
 * than it could be read.
 */
function hasVisibleDeliverable(toolCall: ToolCall): boolean {
  if (toolCall.name !== 'af_propose_template_patch') return false;
  if (!toolCall.result || typeof toolCall.result !== 'object') return false;
  const r = toolCall.result as Record<string, unknown>;
  return r.status === 'preview' || r.status === 'needs_clarification';
}

function AssistantBubble({ message }: { message: ChatMessage }) {
  const hasContent = message.text || message.toolCalls.length > 0;

  // Show only the deliverable-producing tool calls. Read-only / step tools
  // (af_list_templates, af_get_metrics, etc.) are no longer rendered as
  // ephemeral chips — they returned in tens of milliseconds in testing,
  // flashed faster than the eye could read, and duplicated information
  // that's already in the agent's prose answer. Confirmation banners
  // still surface for destructive tools mid-stream.
  const deliverableCalls = message.toolCalls.filter(hasVisibleDeliverable);

  return (
    <div className="flex justify-start">
      <div className="max-w-[90%] space-y-2">
        {deliverableCalls.map((tc) => (
          <ToolCallCard key={tc.toolUseId} toolCall={tc} />
        ))}

        {message.text && (
          <div
            className={cn(
              'rounded-[14px] bg-cream-warm border-[1.5px] border-line px-4 py-2.5',
              'text-[14px] text-charcoal',
              'transition-opacity duration-200',
            )}
            role="article"
            aria-label="Assistant message"
          >
            <MarkdownText text={message.text} />
          </div>
        )}

        {!hasContent && (
          <div className="flex items-center gap-1.5 px-4 py-2.5" aria-label="Assistant is thinking">
            <span className="w-1.5 h-1.5 rounded-full bg-charcoal-soft animate-pulse" />
            <span
              className="w-1.5 h-1.5 rounded-full bg-charcoal-soft animate-pulse"
              style={{ animationDelay: '0.2s' }}
            />
            <span
              className="w-1.5 h-1.5 rounded-full bg-charcoal-soft animate-pulse"
              style={{ animationDelay: '0.4s' }}
            />
          </div>
        )}
      </div>
    </div>
  );
}

export function MessageList({ messages }: MessageListProps) {
  const assistantName = useActiveAssistantName();
  const bottomRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  if (messages.length === 0) {
    return (
      <div className="flex-1 flex items-center justify-center px-6 text-center">
        <div className="space-y-2">
          <p className="font-serif text-[15px] text-charcoal font-medium">
            Tell {assistantName} what to do
          </p>
          <p className="text-[12px] text-charcoal-soft">
            Ask {assistantName} to query users, draft emails, find replies, or report on analytics —
            in plain language.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
      {messages.map((message) => {
        if (message.role === 'model_switched') {
          return (
            <div
              key={message.id}
              className="flex justify-center"
              aria-label={`Model switched to ${message.modelSwitchedTo ?? message.text}`}
            >
              <span className="text-[11px] italic text-charcoal-soft font-mono">
                Model switched to {message.modelSwitchedTo ?? message.text}
              </span>
            </div>
          );
        }
        return message.role === 'user' ? (
          <UserBubble key={message.id} message={message} />
        ) : (
          <AssistantBubble key={message.id} message={message} />
        );
      })}
      <div ref={bottomRef} />
    </div>
  );
}
