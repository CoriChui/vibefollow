/**
 * useVoiceRecording — dictation hook with two interaction models.
 *
 * CLICK-TO-TOGGLE (current default — wire `toggle` to onClick):
 *   first click → start recording (stays recording);
 *   second click → stop + transcribe;
 *   a click while transcribing is ignored.
 *
 *   const rec = useVoiceRecording({ onTranscript: (t) => … });
 *   <button onClick={() => rec.toggle()} aria-pressed={rec.phase === 'recording'}>🎙</button>
 *
 * PRESS-AND-HOLD (legacy — wire `bind`):
 *   mousedown / touchstart → arm the recording. We DON'T flip the
 *     phase to 'recording' yet — that only happens once getUserMedia
 *     resolves and MediaRecorder.start() runs. Otherwise a quick
 *     click would flash 'recording' and snap back to 'idle'.
 *   mouseup / touchend / mouseleave (while held) → stop + transcribe.
 *
 * Both paths share the same start/stop core. If a recording is ended
 * before the stream is ready (quick release, or a second toggle while
 * still arming), the pending start is cancelled silently — no phase
 * change, no flicker. Once cached permission is granted the
 * getUserMedia wait is <50ms.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { parseWebEnv } from '@/lib/env';

const TRANSCRIBE_PATH = '/chat/transcribe';
const DEFAULT_MAX_MS = 60_000;

export type RecordingPhase = 'idle' | 'recording' | 'transcribing' | 'error';

interface Options {
  onTranscript: (text: string) => void;
  maxDurationMs?: number;
  onPhaseChange?: (phase: RecordingPhase) => void;
}

interface BindHandlers {
  onMouseDown: (e: React.MouseEvent) => void;
  onMouseUp: (e: React.MouseEvent) => void;
  onMouseLeave: (e: React.MouseEvent) => void;
  onTouchStart: (e: React.TouchEvent) => void;
  onTouchEnd: (e: React.TouchEvent) => void;
  onTouchCancel: (e: React.TouchEvent) => void;
  onContextMenu: (e: React.MouseEvent) => void;
}

export interface VoiceRecordingState {
  phase: RecordingPhase;
  interim: string;
  elapsedMs: number;
  error: string | null;
  /** The live MediaStream while recording — consumers (e.g. the
   *  VoiceCandles waveform) tap into this via Web Audio's
   *  AnalyserNode. `null` outside of the recording phase. */
  stream: MediaStream | null;
  bind: BindHandlers;
  /** Click-to-toggle: call once to start recording, call again to stop
   *  and transcribe. Ignored while transcription is in flight. */
  toggle: () => void;
  resetError: () => void;
  cancel: () => void;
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
  onPhaseChange,
}: Options): VoiceRecordingState {
  const [phase, setPhaseState] = useState<RecordingPhase>('idle');
  const [interim, setInterim] = useState('');
  const [elapsedMs, setElapsedMs] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [stream, setStream] = useState<MediaStream | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const startedAtRef = useRef(0);
  const autoStopRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const tickRef = useRef<ReturnType<typeof setInterval> | null>(null);
  // Set when the user releases the press before getUserMedia
  // resolved. The async path checks this and bails — no phase
  // change, no flicker.
  const cancelledRef = useRef(false);
  const onTranscriptRef = useRef(onTranscript);
  onTranscriptRef.current = onTranscript;
  const onPhaseChangeRef = useRef(onPhaseChange);
  onPhaseChangeRef.current = onPhaseChange;
  const phaseRef = useRef<RecordingPhase>('idle');
  const isArmedRef = useRef(false);

  const setPhase = useCallback((next: RecordingPhase) => {
    phaseRef.current = next;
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
        setError('No speech detected — hold a bit longer.');
        setPhase('error');
        return;
      }
      onTranscriptRef.current(text);
      setInterim('');
      setPhase('idle');
    },
    [setPhase],
  );

  const stop = useCallback(() => {
    clearTimers();
    const recorder = recorderRef.current;
    if (!recorder) {
      // Press released before MediaRecorder ever attached. Just
      // mark the pending start as cancelled.
      cancelledRef.current = true;
      isArmedRef.current = false;
      return;
    }
    const mimeType = recorder.mimeType || 'audio/webm';
    recorder.onstop = () => {
      streamRef.current?.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
      setStream(null);
      const blob = new Blob(chunksRef.current, { type: mimeType });
      chunksRef.current = [];
      recorderRef.current = null;
      if (blob.size === 0) {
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
  }, [clearTimers, setPhase, transcribeBlob]);

  const start = useCallback(async () => {
    if (isArmedRef.current || phaseRef.current === 'recording') return;
    setError(null);
    setInterim('');
    setElapsedMs(0);
    cancelledRef.current = false;
    isArmedRef.current = true;

    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch {
      isArmedRef.current = false;
      setError('Microphone permission denied.');
      setPhase('error');
      return;
    }
    // Press was released before the stream became available. Drop it
    // silently and stay idle — the button never flashed 'recording',
    // so there's no flicker.
    if (cancelledRef.current) {
      stream.getTracks().forEach((t) => t.stop());
      cancelledRef.current = false;
      isArmedRef.current = false;
      return;
    }
    streamRef.current = stream;
    setStream(stream);
    const mimeType = pickMimeType();
    const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
    chunksRef.current = [];
    recorder.ondataavailable = (e) => {
      if (e.data && e.data.size > 0) chunksRef.current.push(e.data);
    };
    recorder.start();
    recorderRef.current = recorder;
    isArmedRef.current = false;
    startedAtRef.current = Date.now();
    // NOW flip the phase. The button only enters its "recording"
    // visual once the recorder is actually running.
    setPhase('recording');
    tickRef.current = setInterval(() => {
      setElapsedMs(Date.now() - startedAtRef.current);
    }, 200);
    autoStopRef.current = setTimeout(() => stop(), maxDurationMs);
  }, [maxDurationMs, setPhase, stop]);

  const startPress = useCallback(() => {
    if (phaseRef.current === 'transcribing') return;
    void start();
  }, [start]);

  const endPress = useCallback(() => {
    if (isArmedRef.current && phaseRef.current !== 'recording') {
      // Still waiting on getUserMedia — cancel the pending start.
      cancelledRef.current = true;
      return;
    }
    if (phaseRef.current === 'recording') stop();
  }, [stop]);

  const onMouseDown = useCallback(
    (e: React.MouseEvent) => {
      if (e.button !== 0) return;
      e.preventDefault();
      startPress();
    },
    [startPress],
  );
  const onMouseUp = useCallback(
    (e: React.MouseEvent) => {
      e.preventDefault();
      endPress();
    },
    [endPress],
  );
  const onMouseLeave = useCallback(() => {
    endPress();
  }, [endPress]);
  const onTouchStart = useCallback(
    (e: React.TouchEvent) => {
      e.preventDefault();
      startPress();
    },
    [startPress],
  );
  const onTouchEnd = useCallback(
    (e: React.TouchEvent) => {
      e.preventDefault();
      endPress();
    },
    [endPress],
  );
  const onTouchCancel = useCallback(() => {
    endPress();
  }, [endPress]);
  const onContextMenu = useCallback((e: React.MouseEvent) => {
    e.preventDefault();
  }, []);

  /** Click-to-toggle dictation.
   *  - If idle/error: start recording (stays recording until next call).
   *  - If recording, or still arming (getUserMedia pending): stop + transcribe,
   *    or cancel the pending arm cleanly.
   *  - If transcribing: ignore — do nothing. */
  const toggle = useCallback(() => {
    if (phaseRef.current === 'transcribing') return;
    if (phaseRef.current === 'recording' || isArmedRef.current) {
      endPress();
    } else {
      void start();
    }
  }, [start, endPress]);

  const resetError = useCallback(() => {
    setError(null);
    setPhase('idle');
  }, [setPhase]);

  const cancel = useCallback(() => {
    cancelledRef.current = true;
    clearTimers();
    const recorder = recorderRef.current;
    if (recorder) {
      recorder.onstop = () => {
        streamRef.current?.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
        setStream(null);
        recorderRef.current = null;
        chunksRef.current = [];
        setPhase('idle');
        setInterim('');
      };
      try {
        recorder.stop();
      } catch {
        setPhase('idle');
      }
    } else {
      setPhase('idle');
    }
  }, [clearTimers, setPhase]);

  return {
    phase,
    interim,
    elapsedMs,
    error,
    stream,
    bind: {
      onMouseDown,
      onMouseUp,
      onMouseLeave,
      onTouchStart,
      onTouchEnd,
      onTouchCancel,
      onContextMenu,
    },
    toggle,
    resetError,
    cancel,
  };
}
