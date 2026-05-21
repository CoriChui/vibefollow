/**
 * useVoiceRecording — hold-to-talk voice recording hook.
 *
 * Caller wires the returned event handlers to a button:
 *
 *   const rec = useVoiceRecording({ onTranscript: (t) => …, maxDurationMs: 60_000 });
 *   <button {...rec.bind} aria-pressed={rec.phase === 'recording'}>🎙</button>
 *
 * On `mousedown`/`touchstart` recording begins. On `mouseup`/`touchend`
 * (or release outside the button via `mouseleave`/`touchcancel`)
 * recording stops and the audio is sent to /api/chat/transcribe. The
 * final transcript is delivered via `onTranscript`.
 *
 * Press releases shorter than `minHoldMs` (default 300ms) are treated
 * as accidental taps and discarded — no transcription request, no
 * empty-transcript error.
 *
 * The MediaRecorder + SSE transcription wire-up is the same as the
 * chat-input dictation flow; lifted here so the hero card + chat dock
 * + future surfaces can share one implementation.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { parseWebEnv } from '@/lib/env';

const TRANSCRIBE_PATH = '/chat/transcribe';
const DEFAULT_MAX_MS = 60_000;
const DEFAULT_MIN_HOLD_MS = 300;

export type RecordingPhase = 'idle' | 'recording' | 'transcribing' | 'error';

interface Options {
  onTranscript: (text: string) => void;
  /** Max recording duration in ms. Default 60_000. */
  maxDurationMs?: number;
  /** Releases shorter than this discard the recording. Default 300ms. */
  minHoldMs?: number;
  /** Called whenever the phase changes (idle/recording/transcribing/error). */
  onPhaseChange?: (phase: RecordingPhase) => void;
}

export interface VoiceRecordingState {
  phase: RecordingPhase;
  /** Live partial transcript while transcribing (SSE deltas). */
  interim: string;
  /** Milliseconds since `mousedown` while recording. */
  elapsedMs: number;
  /** Human-readable error when phase === 'error'. */
  error: string | null;
  /** Event-handler bag — spread onto the mic button. */
  bind: {
    onMouseDown: (e: React.MouseEvent) => void;
    onMouseUp: (e: React.MouseEvent) => void;
    onMouseLeave: (e: React.MouseEvent) => void;
    onTouchStart: (e: React.TouchEvent) => void;
    onTouchEnd: (e: React.TouchEvent) => void;
    onTouchCancel: (e: React.TouchEvent) => void;
  };
  /** Clear an error state so the next press starts fresh. */
  resetError: () => void;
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
  for (const c of ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg']) {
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
    if (line.startsWith('event:')) eventName = line.slice(6).trim();
    else if (line.startsWith('data:')) dataLines.push(line.slice(5).trim());
  }
  if (dataLines.length === 0) return null;
  try {
    return { event: eventName, data: JSON.parse(dataLines.join('\n')) as Record<string, unknown> };
  } catch {
    return null;
  }
}

export function useVoiceRecording({
  onTranscript,
  maxDurationMs = DEFAULT_MAX_MS,
  minHoldMs = DEFAULT_MIN_HOLD_MS,
  onPhaseChange,
}: Options): VoiceRecordingState {
  const [phase, setPhaseState] = useState<RecordingPhase>('idle');
  const [interim, setInterim] = useState('');
  const [elapsedMs, setElapsedMs] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const startedAtRef = useRef(0);
  const autoStopRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const tickRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const onTranscriptRef = useRef(onTranscript);
  onTranscriptRef.current = onTranscript;
  const onPhaseChangeRef = useRef(onPhaseChange);
  onPhaseChangeRef.current = onPhaseChange;

  const setPhase = useCallback((next: RecordingPhase) => {
    setPhaseState(next);
    onPhaseChangeRef.current?.(next);
  }, []);

  const clearTimers = useCallback((): void => {
    if (autoStopRef.current) {
      clearTimeout(autoStopRef.current);
      autoStopRef.current = null;
    }
    if (tickRef.current) {
      clearInterval(tickRef.current);
      tickRef.current = null;
    }
  }, []);

  useEffect(() => () => clearTimers(), [clearTimers]);

  const transcribeBlob = useCallback(
    async (blob: Blob, mimeType: string) => {
      setPhase('transcribing');
      setInterim('');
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
      onTranscriptRef.current(text);
      setInterim('');
      setPhase('idle');
    },
    [setPhase],
  );

  const stop = useCallback(
    (opts: { discard?: boolean } = {}) => {
      clearTimers();
      const recorder = recorderRef.current;
      if (!recorder) {
        setPhase('idle');
        return;
      }
      const heldMs = Date.now() - startedAtRef.current;
      const tooShort = heldMs < minHoldMs;
      const mimeType = recorder.mimeType || 'audio/webm';
      recorder.onstop = () => {
        streamRef.current?.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
        const blob = new Blob(chunksRef.current, { type: mimeType });
        chunksRef.current = [];
        recorderRef.current = null;
        if (opts.discard || tooShort || blob.size === 0) {
          setPhase('idle');
          setInterim('');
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
    [clearTimers, minHoldMs, setPhase, transcribeBlob],
  );

  const start = useCallback(async () => {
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
    recorder.start();
    recorderRef.current = recorder;
    startedAtRef.current = Date.now();
    setPhase('recording');
    tickRef.current = setInterval(() => {
      setElapsedMs(Date.now() - startedAtRef.current);
    }, 200);
    autoStopRef.current = setTimeout(() => stop(), maxDurationMs);
  }, [maxDurationMs, setPhase, stop]);

  const onMouseDown = useCallback(
    (e: React.MouseEvent) => {
      // Only left mouse button. Don't react to a press while a previous
      // recording is still transcribing — would spawn overlapping fetches.
      if (e.button !== 0 || phase !== 'idle') return;
      e.preventDefault();
      void start();
    },
    [phase, start],
  );

  const onMouseUp = useCallback(
    (e: React.MouseEvent) => {
      if (phase !== 'recording') return;
      e.preventDefault();
      stop();
    },
    [phase, stop],
  );

  const onMouseLeave = useCallback(
    (_e: React.MouseEvent) => {
      // Dragging off the button mid-press = release with discard. Mirrors
      // WhatsApp / Telegram voice notes — slide off to cancel.
      if (phase !== 'recording') return;
      stop({ discard: true });
    },
    [phase, stop],
  );

  const onTouchStart = useCallback(
    (e: React.TouchEvent) => {
      if (phase !== 'idle') return;
      e.preventDefault();
      void start();
    },
    [phase, start],
  );

  const onTouchEnd = useCallback(
    (e: React.TouchEvent) => {
      if (phase !== 'recording') return;
      e.preventDefault();
      stop();
    },
    [phase, stop],
  );

  const onTouchCancel = useCallback(
    (_e: React.TouchEvent) => {
      if (phase !== 'recording') return;
      stop({ discard: true });
    },
    [phase, stop],
  );

  const resetError = useCallback(() => {
    setError(null);
    setPhase('idle');
  }, [setPhase]);

  return {
    phase,
    interim,
    elapsedMs,
    error,
    bind: {
      onMouseDown,
      onMouseUp,
      onMouseLeave,
      onTouchStart,
      onTouchEnd,
      onTouchCancel,
    },
    resetError,
  };
}
