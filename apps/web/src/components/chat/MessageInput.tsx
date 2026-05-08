import { useRef, type KeyboardEvent } from 'react';
import { Textarea } from '@/components/ui/textarea';

interface MessageInputProps {
  onSubmit: (text: string) => void;
  disabled: boolean;
  /**
   * Placeholder shown when the input is disabled. Lets callers
   * distinguish session-loading from a streaming response.
   */
  disabledPlaceholder?: string;
}

export function MessageInput({
  onSubmit,
  disabled,
  disabledPlaceholder = 'Waiting for response…',
}: MessageInputProps) {
  const ref = useRef<HTMLTextAreaElement>(null);

  function handleKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      submit();
    }
  }

  function submit() {
    const text = ref.current?.value.trim() ?? '';
    if (!text || disabled) return;
    if (ref.current) ref.current.value = '';
    onSubmit(text);
  }

  return (
    <div className="px-4 py-3 border-t border-charcoal shrink-0">
      <div className="flex items-end gap-2">
        <Textarea
          ref={ref}
          rows={2}
          disabled={disabled}
          onKeyDown={handleKeyDown}
          placeholder={disabled ? disabledPlaceholder : 'Ask about your pipeline…'}
          className="flex-1 min-h-[56px] resize-none text-[13px]"
          aria-label="Chat message input"
        />
        <button
          type="button"
          onClick={submit}
          disabled={disabled}
          className="shrink-0 rounded-pill bg-charcoal px-3 py-2 text-[12px] font-medium font-sans text-cream hover:bg-charcoal/80 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
          aria-label="Send message"
        >
          Send
        </button>
      </div>
      <p className="mt-1 text-[10px] font-mono text-charcoal-soft">
        Enter to send · Shift+Enter for newline
      </p>
    </div>
  );
}
