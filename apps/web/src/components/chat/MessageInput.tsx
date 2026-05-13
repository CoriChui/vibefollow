import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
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

// ── Web Speech API ───────────────────────────────────────────────────────────
//
// Browser support: Chrome, Edge, Safari (under `webkitSpeechRecognition`).
// Firefox does not implement it. The mic button is hidden when no
// constructor is available, so unsupported browsers see the same input they
// had before. We deliberately avoid pulling in a server-side STT fallback —
// the cost/latency isn't worth it until a customer asks for it.

interface SpeechRecognitionAlternative {
  readonly transcript: string;
  readonly confidence: number;
}
interface SpeechRecognitionResult {
  readonly length: number;
  readonly isFinal: boolean;
  item(index: number): SpeechRecognitionAlternative;
  [index: number]: SpeechRecognitionAlternative;
}
interface SpeechRecognitionResultList {
  readonly length: number;
  item(index: number): SpeechRecognitionResult;
  [index: number]: SpeechRecognitionResult;
}
interface SpeechRecognitionEvent extends Event {
  readonly resultIndex: number;
  readonly results: SpeechRecognitionResultList;
}
interface SpeechRecognitionLike extends EventTarget {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  start(): void;
  stop(): void;
  abort(): void;
  onresult: ((ev: SpeechRecognitionEvent) => void) | null;
  onend: (() => void) | null;
  onerror: (() => void) | null;
}
type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as Window &
    typeof globalThis & {
      SpeechRecognition?: SpeechRecognitionCtor;
      webkitSpeechRecognition?: SpeechRecognitionCtor;
    };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

export function MessageInput({
  onSubmit,
  disabled,
  disabledPlaceholder = 'Waiting for response…',
}: MessageInputProps) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const [recording, setRecording] = useState(false);
  const [dictationSupported, setDictationSupported] = useState(false);
  const [dictationError, setDictationError] = useState<string | null>(null);

  // Detect support once on mount. Done in an effect so SSR / jsdom test
  // environments without window don't break the initial render.
  useEffect(() => {
    setDictationSupported(getSpeechRecognitionCtor() !== null);
  }, []);

  // Clean up an in-flight recognition session on unmount so we don't leak the
  // microphone permission or stall the next mount with a stuck session.
  useEffect(() => {
    return () => {
      try {
        recognitionRef.current?.abort();
      } catch {
        // best-effort
      }
      recognitionRef.current = null;
    };
  }, []);

  function handleKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      submit();
    }
  }

  function submit() {
    const text = ref.current?.value.trim() ?? '';
    if (!text || disabled) return;
    if (recording) stopDictation();
    if (ref.current) ref.current.value = '';
    onSubmit(text);
  }

  function startDictation() {
    setDictationError(null);
    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) {
      setDictationError('Speech recognition not supported in this browser.');
      return;
    }
    const recognition = new Ctor();
    recognition.lang = (typeof navigator !== 'undefined' && navigator.language) || 'en-US';
    recognition.continuous = true;
    recognition.interimResults = false; // only commit finalised phrases

    recognition.onresult = (event) => {
      // Walk every result that finalised in this batch and append. We append
      // (not replace) so the founder can dictate, edit by hand, dictate
      // more — the textarea value at any moment is "what they have so far."
      let finalised = '';
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const result = event.results[i];
        if (result && result.isFinal && result[0]) {
          finalised += result[0].transcript;
        }
      }
      if (finalised.length > 0 && ref.current) {
        const existing = ref.current.value;
        const needsSpace = existing.length > 0 && !/\s$/.test(existing);
        ref.current.value = existing + (needsSpace ? ' ' : '') + finalised.trim();
      }
    };
    recognition.onerror = () => {
      // Permission denied, no-speech, network glitch — fall through to the
      // graceful "off" state. The button stays clickable so the founder can
      // retry. We surface a short banner so they know why.
      setDictationError('Dictation stopped. Check microphone permissions.');
      setRecording(false);
    };
    recognition.onend = () => {
      setRecording(false);
    };

    try {
      recognition.start();
      recognitionRef.current = recognition;
      setRecording(true);
    } catch {
      setDictationError('Could not start dictation. Try again.');
    }
  }

  function stopDictation() {
    try {
      recognitionRef.current?.stop();
    } catch {
      // best-effort — onend will still fire and reset state
    }
    setRecording(false);
  }

  function toggleDictation() {
    if (recording) stopDictation();
    else startDictation();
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
        {dictationSupported && (
          <button
            type="button"
            onClick={toggleDictation}
            disabled={disabled}
            aria-pressed={recording}
            aria-label={recording ? 'Stop dictation' : 'Start dictation'}
            title={recording ? 'Stop dictation' : 'Dictate a message'}
            className={`shrink-0 rounded-pill border-[1.5px] px-3 py-2 text-[12px] font-medium font-sans transition-colors disabled:opacity-50 disabled:cursor-not-allowed ${
              recording
                ? 'border-rust bg-rust text-cream animate-pulse'
                : 'border-charcoal text-charcoal hover:bg-charcoal hover:text-cream'
            }`}
          >
            {recording ? '● Rec' : '🎤'}
          </button>
        )}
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
        {dictationSupported && ' · 🎤 to dictate'}
      </p>
      {dictationError && (
        <p className="mt-1 text-[11px] text-rust" role="alert">
          {dictationError}
        </p>
      )}
    </div>
  );
}
