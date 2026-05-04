import { useEffect, useRef } from 'react';
import { cn } from '@/lib/utils';
import type { ChatMessage } from '@/hooks/useChatStream';
import { ToolCallCard } from './ToolCallCard';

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

function AssistantBubble({ message }: { message: ChatMessage }) {
  const hasContent = message.text || message.toolCalls.length > 0;

  return (
    <div className="flex justify-start">
      <div className="max-w-[90%] space-y-2">
        {message.toolCalls.map((tc) => (
          <ToolCallCard key={tc.toolUseId} toolCall={tc} />
        ))}

        {message.text && (
          <div
            className={cn(
              'rounded-[14px] bg-cream-warm border-[1.5px] border-line px-4 py-2.5',
              'text-[14px] leading-[1.6] text-charcoal whitespace-pre-wrap',
            )}
            role="article"
            aria-label="Assistant message"
          >
            {message.text}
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
  const bottomRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  if (messages.length === 0) {
    return (
      <div className="flex-1 flex items-center justify-center px-6 text-center">
        <div className="space-y-2">
          <p className="font-serif text-[15px] text-charcoal font-medium">
            Ask about your pipeline
          </p>
          <p className="text-[12px] text-charcoal-soft">
            Query users, drafts, replies, and analytics using natural language.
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
