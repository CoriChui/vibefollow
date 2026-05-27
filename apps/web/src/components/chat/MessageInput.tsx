import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react';
import { Textarea } from '@/components/ui/textarea';
import { parseWebEnv } from '@/lib/env';
import { useVisualViewport } from '@/lib/viewport';

interface MessageInputProps {
  onSubmit: (text: string) => void;
  disabled: boolean;
  /**
   * Placeholder shown when the input is disabled. Lets callers
   * distinguish session-loading from a streaming response.
   */
  disabledPlaceholder?: string;
  /**
   * Active-state placeholder. Defaults to "Tell Reese what to do…" but
   * callers thread in the project's `assistantName` so the placeholder
   * reflects the founder's chosen name (e.g. "Tell Morgan what to do…").
   */
  placeholder?: string;
  /**
   * When `true`, the composer subscribes to `useVisualViewport` and
   * dodges the iOS Safari virtual keyboard by translating itself up by
   * the keyboard's inset. Used by the mobile bottom-sheet variant of
   * `<ChatSlideOver>`; at md+ the composer sits at the natural bottom
   * of the right-anchored slide-over and this flag stays `false`.
   */
  dodgeKeyboard?: boolean;
  /**
   * When `true`, the internal dictation mic button (and its hint
   * suffix in the footer) is suppressed. Used by the ExpandingChatDock
   * which owns its own larger hold-to-talk mic to the left of the
   * input — rendering both creates two adjacent mic affordances for
   * the same action.
   */
  hideDictation?: boolean;
  /**
   * When `true`, the footer hint ("Enter to send · Shift+Enter for
   * newline · 🎙 to dictate") is suppressed entirely. Used by the
   * ExpandingChatDock so the mic + input + Send sit on one row
   * without the footer pushing the composer taller. The dock surfaces
   * the same affordances via its own chrome.
   */
  hideFooter?: boolean;
  /**
   * When `true`, MessageInput drops its own outer chrome (border-t,
   * padding, background) and the inner row uses `items-center`
   * instead of `items-end`. Used when the composer is embedded inside
   * another container that already provides padding + bg (the
   * ExpandingChatDock) so the dock's mic, the Textarea, and the Send
   * button share a single horizontal centre line.
   */
  bare?: boolean;
}

// ── Server-side STT via gpt-4o-transcribe ────────────────────────────────────
//
// Replaces the prior Web Speech API path so the feature works in Firefox,
// auto-detects language across 100+ tongues, and benefits from a notably
// lower word-error rate. Audio is captured by the browser's MediaRecorder,
// uploaded as a single blob when the founder stops dictating, then streamed
// back as Server-Sent Events from `POST /api/chat/transcribe`.

const TRANSCRIBE_PATH = '/chat/transcribe';

function getApiUrl(): string {
  try {
    return parseWebEnv(import.meta.env).VITE_API_URL;
  } catch {
    const raw = (import.meta.env as Record<string, string | undefined>).VITE_API_URL;
    return raw ?? '';
  }
}

function mediaRecorderSupported(): boolean {
  if (typeof window === 'undefined') return false;
  return (
    typeof window.MediaRecorder !== 'undefined' && Boolean(navigator.mediaDevices?.getUserMedia)
  );
}

/** Pick the most universally-supported audio mimetype for the runtime. */
function pickMimeType(): string {
  if (typeof MediaRecorder === 'undefined') return '';
  const candidates = ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus', 'audio/mp4'];
  for (const c of candidates) {
    if (MediaRecorder.isTypeSupported?.(c)) return c;
  }
  return '';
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

function SpinnerDot() {
  return (
    <span
      role="img"
      aria-label="Transcribing"
      className="inline-block w-3 h-3 rounded-full border-[1.5px] border-current border-t-transparent animate-spin"
    />
  );
}

// ── Component ────────────────────────────────────────────────────────────────

type DictationPhase = 'idle' | 'recording' | 'transcribing';

const TOKEN_KEY = 'arm.token';

export function MessageInput({
  onSubmit,
  disabled,
  disabledPlaceholder = 'Waiting for response…',
  placeholder = 'Tell Reese what to do…',
  dodgeKeyboard = false,
  hideDictation = false,
  hideFooter = false,
  bare = false,
}: MessageInputProps) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const abortRef = useRef<AbortController | null>(null);

  // iOS Safari virtual-keyboard inset. We translate the composer up by
  // `window.innerHeight - visualViewport.height` so the input + Send
  // button never disappear behind the keyboard. Subscribed unconditionally
  // (the hook is cheap) but the transform is only applied when
  // `dodgeKeyboard` is `true` so the desktop layout is unaffected.
  const { height: vvHeight } = useVisualViewport();
  const innerHeight = typeof window === 'undefined' ? vvHeight : window.innerHeight;
  // `keyboardInset` is the number of pixels the virtual keyboard occludes
  // at the bottom of the layout viewport. 0 when no keyboard is present.
  const keyboardInset = Math.max(0, innerHeight - vvHeight);
  const composerStyle: CSSProperties | undefined =
    dodgeKeyboard && keyboardInset > 0
      ? { transform: `translateY(-${keyboardInset}px)` }
      : undefined;

  const [phase, setPhase] = useState<DictationPhase>('idle');
  const [dictationSupported, setDictationSupported] = useState(false);
  const [dictationError, setDictationError] = useState<string | null>(null);
  // Interim transcript streamed back from the server as SSE `delta` events
  // arrive. Rendered as a small italic "listening" preview so the founder
  // sees their words appearing live, without polluting the textarea with
  // text they might need to delete.
  const [interim, setInterim] = useState('');

  useEffect(() => {
    setDictationSupported(mediaRecorderSupported());
  }, []);

  // Release the mic + abort any in-flight transcription on unmount so we
  // don't leak the OS-level permission or a server-side stream.
  useEffect(() => {
    return () => {
      try {
        recorderRef.current?.stop();
      } catch {
        // best-effort
      }
      streamRef.current?.getTracks().forEach((t) => t.stop());
      abortRef.current?.abort();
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
    // Submitting while still recording: stop the recorder, but don't wait
    // for the transcription to finish — the founder explicitly committed.
    if (phase === 'recording') stopRecording({ discardTranscript: true });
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

  async function startRecording() {
    setDictationError(null);
    setInterim('');
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch {
      setDictationError('Microphone permission denied.');
      return;
    }
    streamRef.current = stream;
    const mimeType = pickMimeType();
    const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
    chunksRef.current = [];
    recorder.ondataavailable = (e) => {
      if (e.data && e.data.size > 0) chunksRef.current.push(e.data);
    };
    recorder.onstop = () => {
      // Tracks released here, not on `stopRecording`, so we keep the mic
      // alive across short pauses inside MediaRecorder's internal state.
      streamRef.current?.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    };
    recorder.start();
    recorderRef.current = recorder;
    setPhase('recording');
  }

  function stopRecording(opts?: { discardTranscript?: boolean }) {
    const recorder = recorderRef.current;
    if (!recorder) {
      setPhase('idle');
      return;
    }
    const mimeType = recorder.mimeType || 'audio/webm';
    recorder.onstop = () => {
      streamRef.current?.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
      const blob = new Blob(chunksRef.current, { type: mimeType });
      chunksRef.current = [];
      recorderRef.current = null;
      if (opts?.discardTranscript || blob.size === 0) {
        setPhase('idle');
        return;
      }
      void transcribeBlob(blob, mimeType);
    };
    try {
      recorder.stop();
    } catch {
      // Already stopped — fall through.
      setPhase('idle');
    }
  }

  async function transcribeBlob(blob: Blob, mimeType: string) {
    setPhase('transcribing');
    const apiUrl = getApiUrl();
    if (!apiUrl) {
      setDictationError('API URL not configured.');
      setPhase('idle');
      return;
    }
    const controller = new AbortController();
    abortRef.current = controller;

    const form = new FormData();
    const ext = mimeType.includes('mp4') ? 'mp4' : mimeType.includes('ogg') ? 'ogg' : 'webm';
    form.append('audio', blob, `speech.${ext}`);

    const headers: Record<string, string> = {};
    const token = (() => {
      try {
        return globalThis.localStorage?.getItem(TOKEN_KEY) ?? null;
      } catch {
        return null;
      }
    })();
    if (token) headers['Authorization'] = `Bearer ${token}`;

    let response: Response;
    try {
      response = await fetch(`${apiUrl}${TRANSCRIBE_PATH}`, {
        method: 'POST',
        body: form,
        credentials: 'include',
        signal: controller.signal,
        headers,
      });
    } catch {
      setDictationError('Could not reach the transcription service.');
      setPhase('idle');
      return;
    }

    if (!response.ok || !response.body) {
      setDictationError(`Transcription failed (HTTP ${response.status}).`);
      setPhase('idle');
      return;
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder('utf-8');
    let buffer = '';
    let aggregate = '';
    let finalText: string | null = null;

    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let sepIdx: number;
        while ((sepIdx = buffer.indexOf('\n\n')) !== -1) {
          const rawEvent = buffer.slice(0, sepIdx);
          buffer = buffer.slice(sepIdx + 2);
          const parsed = parseClientSseEvent(rawEvent);
          if (!parsed) continue;
          if (parsed.event === 'delta' && typeof parsed.data.delta === 'string') {
            aggregate += parsed.data.delta;
            setInterim(aggregate.trim());
          } else if (parsed.event === 'done' && typeof parsed.data.text === 'string') {
            finalText = parsed.data.text;
          } else if (parsed.event === 'error' && typeof parsed.data.message === 'string') {
            setDictationError(parsed.data.message);
          }
        }
      }
    } catch {
      setDictationError('Transcription stream interrupted.');
    }

    if (finalText && finalText.trim().length > 0) {
      appendToTextarea(finalText);
    } else if (aggregate.trim().length > 0) {
      // Fall back to whatever we streamed if the server never sent `done`.
      appendToTextarea(aggregate);
    }
    setInterim('');
    setPhase('idle');
    abortRef.current = null;
  }

  function toggleDictation() {
    if (phase === 'recording') {
      stopRecording();
    } else if (phase === 'idle') {
      void startRecording();
    }
    // phase === 'transcribing' is non-cancellable from the UI — let it
    // finish so we don't strand partial state.
  }

  const recording = phase === 'recording';
  const transcribing = phase === 'transcribing';
  const buttonLabel = recording
    ? 'Stop dictation'
    : transcribing
      ? 'Transcribing…'
      : 'Start dictation';
  const buttonTitle = recording
    ? 'Stop dictation'
    : transcribing
      ? 'Waiting for transcript'
      : 'Dictate a message';

  return (
    <div
      // `transition-transform` + `will-change-transform` so the dodge
      // animation is GPU-accelerated and never re-layouts the messages
      // list above. The transform is only set when `dodgeKeyboard` is on
      // AND a virtual keyboard is actually present (keyboardInset > 0).
      // `bare` mode (used inside the dock) drops the chrome — the
      // parent provides padding + border + background.
      className={
        bare
          ? 'shrink-0 transition-transform duration-150 will-change-transform'
          : 'px-4 py-3 border-t border-charcoal shrink-0 bg-cream transition-transform duration-150 will-change-transform'
      }
      style={composerStyle}
      data-testid="chat-composer"
      data-keyboard-inset={keyboardInset > 0 ? keyboardInset : undefined}
    >
      <div className={bare ? 'flex items-center gap-2' : 'flex items-end gap-2'}>
        <Textarea
          ref={ref}
          rows={2}
          disabled={disabled}
          onKeyDown={handleKeyDown}
          placeholder={disabled ? disabledPlaceholder : placeholder}
          className="flex-1 min-h-[56px] resize-none text-[13px]"
          aria-label="Chat message input"
        />
        {dictationSupported && !hideDictation && (
          <button
            type="button"
            onClick={toggleDictation}
            disabled={disabled || transcribing}
            aria-pressed={recording}
            aria-label={buttonLabel}
            title={buttonTitle}
            // 44×44px touch target — meets WCAG mobile minimum so the mic
            // is tappable inside the bottom sheet without clipping.
            className={`shrink-0 inline-flex items-center justify-center gap-1.5 rounded-pill border-[1.5px] h-11 w-11 transition-colors disabled:opacity-50 disabled:cursor-not-allowed ${
              recording
                ? 'border-rust bg-rust text-cream'
                : transcribing
                  ? 'border-charcoal text-charcoal'
                  : 'border-charcoal text-charcoal hover:bg-charcoal hover:text-cream'
            }`}
          >
            {recording ? (
              <>
                <SoundwaveBars />
                <span className="sr-only">Listening</span>
              </>
            ) : transcribing ? (
              <SpinnerDot />
            ) : (
              <MicIcon />
            )}
          </button>
        )}
        <button
          type="button"
          onClick={submit}
          disabled={disabled}
          // Send is always visible (not Enter-only) at the WCAG 44px touch
          // floor so the founder can tap it inside the bottom sheet on
          // mobile. Sits at `h-11` (44px) regardless of viewport — the
          // padding adapts for compact horizontal density on phones.
          className="shrink-0 inline-flex items-center justify-center rounded-pill bg-charcoal h-11 px-4 text-[13px] font-medium font-sans text-cream hover:bg-charcoal/80 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
          aria-label="Send message"
        >
          Send
        </button>
      </div>

      {/* Live transcript preview — populated by SSE deltas during the
          transcribing phase, then cleared on done. Stays on screen during
          recording too (empty) to avoid layout jump. */}
      {(transcribing || (recording && interim)) && interim && (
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

      {!hideFooter && (
        <p className="mt-1 text-[10px] font-mono text-charcoal-soft">
          Enter to send · Shift+Enter for newline
          {dictationSupported && !hideDictation && (
            <>
              {' · '}
              <span aria-hidden="true">🎙</span> to dictate
              {recording && <span className="text-rust"> · Recording</span>}
              {transcribing && <span className="text-charcoal-soft"> · Transcribing…</span>}
            </>
          )}
        </p>
      )}

      {dictationError && (
        <p className="mt-1 text-[11px] text-rust" role="alert">
          {dictationError}
        </p>
      )}
    </div>
  );
}

/** Same SSE parser shape as the backend's, scoped to the three event
 *  kinds the transcribe controller emits (delta / done / error). */
function parseClientSseEvent(raw: string): { event: string; data: Record<string, unknown> } | null {
  const lines = raw.split('\n');
  let eventName = 'message';
  const dataLines: string[] = [];
  for (const line of lines) {
    if (line.startsWith(':') || line.length === 0) continue;
    if (line.startsWith('event:')) {
      eventName = line.slice(6).trim();
    } else if (line.startsWith('data:')) {
      dataLines.push(line.slice(5).trim());
    }
  }
  if (dataLines.length === 0) return null;
  try {
    return {
      event: eventName,
      data: JSON.parse(dataLines.join('\n')) as Record<string, unknown>,
    };
  } catch {
    return null;
  }
}
