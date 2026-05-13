import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { Textarea } from '@/components/ui/textarea';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';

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

// ── Languages ────────────────────────────────────────────────────────────────
//
// Curated set covering the founders we expect to reach in the first wave.
// Web Speech API accepts BCP-47 codes. The picker is keyboard-friendly and
// persists the last choice in localStorage so a founder doesn't have to
// re-pick every session.

const DICTATION_LANGUAGES: ReadonlyArray<{ value: string; label: string }> = [
  { value: 'en-US', label: 'English (US)' },
  { value: 'en-GB', label: 'English (UK)' },
  { value: 'es-ES', label: 'Español' },
  { value: 'fr-FR', label: 'Français' },
  { value: 'de-DE', label: 'Deutsch' },
  { value: 'pt-BR', label: 'Português' },
  { value: 'ru-RU', label: 'Русский' },
  { value: 'ja-JP', label: '日本語' },
  { value: 'zh-CN', label: '中文 (简体)' },
];

const DICTATION_LANG_KEY = 'arm.chat.dictation.lang';

function resolveDefaultLang(): string {
  // Wrap localStorage access — jsdom test environments don't always provide
  // it, and a SecurityError on private-browsing Safari would otherwise crash
  // the whole component on mount.
  try {
    const stored = globalThis.localStorage?.getItem(DICTATION_LANG_KEY);
    if (stored && DICTATION_LANGUAGES.some((l) => l.value === stored)) return stored;
  } catch {
    // ignore
  }
  const nav = typeof navigator !== 'undefined' ? navigator.language : '';
  // Try exact match first (e.g. 'en-US'), then prefix-match (e.g. 'en' → 'en-US').
  const exact = DICTATION_LANGUAGES.find((l) => l.value === nav);
  if (exact) return exact.value;
  const prefix = nav.split('-')[0];
  const fuzzy = DICTATION_LANGUAGES.find((l) => l.value.startsWith(`${prefix}-`));
  return fuzzy?.value ?? 'en-US';
}

// ── Icon + animated bars ─────────────────────────────────────────────────────

function MicIcon({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      width="16"
      height="16"
      aria-hidden="true"
      className={className}
    >
      <rect x="9" y="3" width="6" height="11" rx="3" />
      <path d="M5 11a7 7 0 0 0 14 0" />
      <path d="M12 18v3" />
    </svg>
  );
}

/** Five vertical bars that animate independent height — the "actively
 *  listening" indicator. Bars use CSS keyframes defined inline in a <style>
 *  tag so we don't have to touch tailwind.config. */
function SoundwaveBars({ className }: { className?: string }) {
  return (
    <span
      role="img"
      aria-label="Listening"
      className={`inline-flex items-end gap-[2px] h-[14px] ${className ?? ''}`}
    >
      <style>{`@keyframes arm-mic-wave-1{0%,100%{height:30%}50%{height:90%}}
@keyframes arm-mic-wave-2{0%,100%{height:60%}50%{height:30%}}
@keyframes arm-mic-wave-3{0%,100%{height:40%}50%{height:100%}}
@keyframes arm-mic-wave-4{0%,100%{height:80%}50%{height:35%}}
@keyframes arm-mic-wave-5{0%,100%{height:25%}50%{height:75%}}`}</style>
      <span
        className="block w-[2px] bg-current rounded-full"
        style={{ animation: 'arm-mic-wave-1 0.9s ease-in-out infinite' }}
      />
      <span
        className="block w-[2px] bg-current rounded-full"
        style={{ animation: 'arm-mic-wave-2 1.1s ease-in-out infinite' }}
      />
      <span
        className="block w-[2px] bg-current rounded-full"
        style={{ animation: 'arm-mic-wave-3 0.8s ease-in-out infinite' }}
      />
      <span
        className="block w-[2px] bg-current rounded-full"
        style={{ animation: 'arm-mic-wave-4 1.0s ease-in-out infinite' }}
      />
      <span
        className="block w-[2px] bg-current rounded-full"
        style={{ animation: 'arm-mic-wave-5 0.85s ease-in-out infinite' }}
      />
    </span>
  );
}

// ── Component ────────────────────────────────────────────────────────────────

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
  const [lang, setLang] = useState<string>('en-US');
  // The latest interim transcript — what the recogniser thinks it heard but
  // hasn't committed yet. Rendered as a small "listening: …" preview line so
  // the founder sees their words appearing in real time without polluting the
  // textarea (which would force them to delete the interim if it was wrong).
  const [interim, setInterim] = useState('');

  // Detect support + resolve initial language once on mount.
  useEffect(() => {
    setDictationSupported(getSpeechRecognitionCtor() !== null);
    setLang(resolveDefaultLang());
  }, []);

  // Persist language preference so the next session opens with the same
  // choice. Wrapped in try/catch — private-browsing Safari throws on
  // localStorage.setItem, and we don't want a persistence failure to kill
  // the chat input.
  useEffect(() => {
    if (!lang) return;
    try {
      globalThis.localStorage?.setItem(DICTATION_LANG_KEY, lang);
    } catch {
      // ignore
    }
  }, [lang]);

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
    setInterim('');
    onSubmit(text);
  }

  function appendToTextarea(text: string) {
    if (!ref.current || text.length === 0) return;
    const existing = ref.current.value;
    const needsSpace = existing.length > 0 && !/\s$/.test(existing);
    ref.current.value = existing + (needsSpace ? ' ' : '') + text.trim();
  }

  function startDictation() {
    setDictationError(null);
    setInterim('');
    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) {
      setDictationError('Speech recognition not supported in this browser.');
      return;
    }
    const recognition = new Ctor();
    recognition.lang = lang;
    recognition.continuous = true;
    // Streaming on — partial phrases stream in as the recogniser is still
    // listening so the founder sees their words appearing live. We split
    // finalised vs interim per onresult tick (see below).
    recognition.interimResults = true;

    recognition.onresult = (event) => {
      let finalised = '';
      let nextInterim = '';
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const result = event.results[i];
        if (!result || !result[0]) continue;
        if (result.isFinal) {
          finalised += result[0].transcript;
        } else {
          nextInterim += result[0].transcript;
        }
      }
      if (finalised.length > 0) {
        appendToTextarea(finalised);
      }
      setInterim(nextInterim.trim());
    };
    recognition.onerror = () => {
      // Permission denied, no-speech, network glitch — fall through to the
      // graceful "off" state. The button stays clickable so the founder can
      // retry. We surface a short banner so they know why.
      setDictationError('Dictation stopped. Check microphone permissions.');
      setRecording(false);
      setInterim('');
    };
    recognition.onend = () => {
      setRecording(false);
      setInterim('');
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
    setInterim('');
  }

  function toggleDictation() {
    if (recording) stopDictation();
    else startDictation();
  }

  const currentLangLabel = DICTATION_LANGUAGES.find((l) => l.value === lang)?.label ?? lang;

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
          <>
            {/* Language picker — shown next to the mic. Compact code-only
                trigger keeps the bottom row tight; full label appears in the
                dropdown items. */}
            <div className="shrink-0 w-[68px]">
              <Select value={lang} onValueChange={setLang}>
                <SelectTrigger
                  aria-label="Dictation language"
                  title={`Dictation language: ${currentLangLabel}`}
                  className="h-[34px] px-2 text-[11px] font-mono"
                >
                  <SelectValue>{lang.split('-')[0].toUpperCase()}</SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {DICTATION_LANGUAGES.map((l) => (
                    <SelectItem key={l.value} value={l.value} className="text-[12px]">
                      <span className="font-mono text-charcoal-soft mr-2">
                        {l.value.split('-')[0].toUpperCase()}
                      </span>
                      {l.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <button
              type="button"
              onClick={toggleDictation}
              disabled={disabled}
              aria-pressed={recording}
              aria-label={recording ? 'Stop dictation' : 'Start dictation'}
              title={recording ? 'Stop dictation' : `Dictate (${currentLangLabel})`}
              className={`shrink-0 inline-flex items-center justify-center gap-1.5 rounded-pill border-[1.5px] h-[34px] min-w-[34px] px-2.5 transition-colors disabled:opacity-50 disabled:cursor-not-allowed ${
                recording
                  ? 'border-rust bg-rust text-cream'
                  : 'border-charcoal text-charcoal hover:bg-charcoal hover:text-cream'
              }`}
            >
              {recording ? (
                <>
                  <SoundwaveBars />
                  <span className="sr-only">Listening</span>
                </>
              ) : (
                <MicIcon />
              )}
            </button>
          </>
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

      {/* Live interim transcript — shown only while the recogniser is
          listening and has heard something but not yet committed it. Italic
          to mirror "still being heard, not final yet"; rust dot mirrors the
          mic-button state. */}
      {recording && interim && (
        <p
          className="mt-2 text-[12px] font-serif italic text-charcoal-soft flex items-start gap-2"
          role="status"
          aria-live="polite"
          data-testid="dictation-interim"
        >
          <span className="inline-block w-1.5 h-1.5 rounded-full bg-rust mt-1.5 shrink-0 animate-pulse" />
          <span className="min-w-0">{interim}</span>
        </p>
      )}

      <p className="mt-1 text-[10px] font-mono text-charcoal-soft">
        Enter to send · Shift+Enter for newline
        {dictationSupported && (
          <>
            {' · '}
            <span aria-hidden="true">🎙</span> to dictate
            {recording && (
              <>
                {' · '}
                <span className="text-rust">Listening in {currentLangLabel}</span>
              </>
            )}
          </>
        )}
      </p>

      {dictationError && (
        <p className="mt-1 text-[11px] text-rust" role="alert">
          {dictationError}
        </p>
      )}
    </div>
  );
}
