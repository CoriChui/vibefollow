/**
 * VoiceCapture — Stage 1 + 2 of the voice campaign pipeline.
 *
 * Records up to maxDurationMs of audio via MediaRecorder, posts to
 * /api/chat/transcribe (the existing OpenAI gpt-4o-transcribe proxy),
 * and streams the resulting transcript back via SSE deltas. The
 * deltas surface in `interim` for live preview; the final text is
 * handed to `onTranscript`.
 *
 * The MediaRecorder + SSE plumbing here mirrors the chat input's
 * dictation flow (apps/web/src/components/chat/MessageInput.tsx
 * §dictation). Inlined rather than extracted into a shared hook
 * because the voice-campaign UX is different enough — auto-stop at
 * 60s, live countdown, confirmation-card handoff — that a shared
 * abstraction would be premature.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { parseWebEnv } from '@/lib/env';
import { MicIcon } from '@/components/ui/mic-icon';

const TRANSCRIBE_PATH = '/chat/transcribe';
const DEFAULT_MAX_MS = 60_000;

type Phase = 'idle' | 'recording' | 'transcribing' | 'error';

interface Props {
  onTranscript: (text: string) => void;
  onCancel?: () => void;
  /** Max recording duration in ms. Default 60_000 (the campaign cap). */
  maxDurationMs?: number;
}

function getApiUrl(): string {
  try {
    return parseWebEnv(import.meta.env).VITE_API_URL;
  } catch {
    const raw = (import.meta.env as Record<string, string | undefined>).VITE_API_URL;
    return raw ?? '';
  }
}

function pickMimeType(): string {
  if (typeof MediaRecorder === 'undefined') return '';
  const candidates = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg'];
  for (const c of candidates) {
    if (MediaRecorder.isTypeSupported?.(c)) return c;
  }
  return '';
}

function parseSseEvent(raw: string): { event: string; data: Record<string, unknown> } | null {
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
    return { event: eventName, data: JSON.parse(dataLines.join('\n')) as Record<string, unknown> };
  } catch {
    return null;
  }
}

export function VoiceCapture({ onTranscript, onCancel, maxDurationMs = DEFAULT_MAX_MS }: Props) {
  const [phase, setPhase] = useState<Phase>('idle');
  const [interim, setInterim] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [elapsedMs, setElapsedMs] = useState(0);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const startedAtRef = useRef<number>(0);
  const autoStopRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const tickRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const stopTimers = useCallback((): void => {
    if (autoStopRef.current) {
      clearTimeout(autoStopRef.current);
      autoStopRef.current = null;
    }
    if (tickRef.current) {
      clearInterval(tickRef.current);
      tickRef.current = null;
    }
  }, []);

  useEffect(() => () => stopTimers(), [stopTimers]);

  const transcribeBlob = useCallback(
    async (blob: Blob, mimeType: string) => {
      setPhase('transcribing');
      const apiUrl = getApiUrl();
      const form = new FormData();
      const ext = mimeType.includes('mp4') ? 'mp4' : mimeType.includes('ogg') ? 'ogg' : 'webm';
      form.append('audio', blob, `speech.${ext}`);

      let response: Response;
      try {
        response = await fetch(`${apiUrl}${TRANSCRIBE_PATH}`, {
          method: 'POST',
          credentials: 'include',
          body: form,
        });
      } catch {
        setError('Could not reach the transcription service.');
        setPhase('error');
        return;
      }
      if (!response.ok || !response.body) {
        setError(`Transcription failed (HTTP ${response.status}).`);
        setPhase('error');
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
          buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, '\n');
          let sepIdx: number;
          while ((sepIdx = buffer.indexOf('\n\n')) !== -1) {
            const rawEvent = buffer.slice(0, sepIdx);
            buffer = buffer.slice(sepIdx + 2);
            const parsed = parseSseEvent(rawEvent);
            if (!parsed) continue;
            if (parsed.event === 'delta' && typeof parsed.data.delta === 'string') {
              aggregate += parsed.data.delta;
              setInterim(aggregate.trim());
            } else if (parsed.event === 'done' && typeof parsed.data.text === 'string') {
              finalText = parsed.data.text;
            } else if (parsed.event === 'error' && typeof parsed.data.message === 'string') {
              setError(parsed.data.message);
              setPhase('error');
              return;
            }
          }
        }
      } catch {
        setError('Transcription stream interrupted.');
        setPhase('error');
        return;
      }

      const text = (finalText ?? aggregate).trim();
      if (!text) {
        setError('No speech detected — try again.');
        setPhase('error');
        return;
      }
      onTranscript(text);
      setPhase('idle');
      setInterim('');
    },
    [onTranscript],
  );

  const stopRecording = useCallback(
    (opts: { cancel?: boolean } = {}) => {
      stopTimers();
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
        if (opts.cancel || blob.size === 0) {
          setPhase('idle');
          return;
        }
        void transcribeBlob(blob, mimeType);
      };
      try {
        recorder.stop();
      } catch {
        setPhase('idle');
      }
    },
    [stopTimers, transcribeBlob],
  );

  const startRecording = useCallback(async () => {
    setError(null);
    setInterim('');
    setElapsedMs(0);
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch {
      setError('Microphone permission denied.');
      setPhase('error');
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
      streamRef.current?.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    };
    recorder.start();
    recorderRef.current = recorder;
    setPhase('recording');
    startedAtRef.current = Date.now();
    tickRef.current = setInterval(() => {
      setElapsedMs(Date.now() - startedAtRef.current);
    }, 200);
    autoStopRef.current = setTimeout(() => stopRecording({ cancel: false }), maxDurationMs);
  }, [maxDurationMs, stopRecording]);

  const remainingSec = Math.max(0, Math.ceil((maxDurationMs - elapsedMs) / 1000));

  return (
    <div className="flex flex-col items-center gap-4" data-testid="voice-capture">
      {phase === 'idle' && (
        <button
          type="button"
          onClick={() => void startRecording()}
          aria-label="Start recording"
          className="relative w-20 h-20 md:w-24 md:h-24 rounded-full border-[1.5px] border-charcoal bg-rust text-cream grid place-items-center hover:scale-105 transition-transform animate-mic-breathe"
        >
          <MicIcon className="w-8 h-8 md:w-10 md:h-10" />
        </button>
      )}

      {phase === 'recording' && (
        <>
          <button
            type="button"
            onClick={() => stopRecording()}
            aria-label="Stop recording"
            className="relative w-20 h-20 md:w-24 md:h-24 rounded-full border-[1.5px] border-charcoal bg-rust text-cream grid place-items-center animate-mic-breathe"
          >
            <span aria-hidden="true" className="text-3xl md:text-4xl">
              ◼
            </span>
          </button>
          <div
            className="font-mono text-[12px] uppercase tracking-[0.18em] text-charcoal-soft"
            data-testid="voice-capture-timer"
          >
            {remainingSec}s remaining · tap to stop
          </div>
        </>
      )}

      {phase === 'transcribing' && (
        <>
          <div className="w-20 h-20 md:w-24 md:h-24 rounded-full border-[1.5px] border-charcoal bg-cream-warm grid place-items-center animate-pulse">
            <span aria-hidden="true" className="text-2xl">
              ⋯
            </span>
          </div>
          <div className="font-mono text-[12px] uppercase tracking-[0.18em] text-charcoal-soft">
            Transcribing…
          </div>
        </>
      )}

      {phase === 'error' && (
        <>
          <div className="w-20 h-20 md:w-24 md:h-24 rounded-full border-[1.5px] border-rust bg-rust/15 grid place-items-center">
            <span aria-hidden="true" className="text-3xl text-rust">
              !
            </span>
          </div>
          <p className="text-sm text-rust text-center max-w-[400px]" role="alert">
            {error}
          </p>
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => {
                setError(null);
                setPhase('idle');
              }}
              className="px-3 py-2 rounded-pill text-sm font-mono uppercase tracking-[0.12em] text-charcoal-soft hover:text-charcoal transition-colors"
            >
              Try again
            </button>
            {onCancel && (
              <button
                type="button"
                onClick={onCancel}
                className="px-3 py-2 rounded-pill text-sm font-mono uppercase tracking-[0.12em] text-charcoal-soft hover:text-charcoal transition-colors"
              >
                Cancel
              </button>
            )}
          </div>
        </>
      )}

      {interim && phase === 'recording' && (
        <p
          className="text-sm text-charcoal-soft italic max-w-[640px] text-center"
          data-testid="voice-capture-interim"
        >
          “{interim}”
        </p>
      )}
    </div>
  );
}
