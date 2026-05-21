/**
 * VoiceCandles — ChatGPT-style audio-reactive waveform.
 *
 * Vertical bars whose heights track the live microphone amplitude.
 * Web Audio's AnalyserNode is connected to the active MediaStream;
 * each animation frame we read the FFT, bin the frequency data into
 * `bars` groups, and write the heights straight to the DOM via refs.
 *
 * No React state updates per frame — re-rendering 8 bars at 60Hz
 * would be wasteful. The component instead owns the canvas-equivalent
 * (a row of <span> elements) and mutates inline `style.height` on
 * each tick.
 *
 * When `stream` is `null` (idle, transcribing, parsing, errored) the
 * bars sit at a small resting height so the slot doesn't collapse.
 */

import { useEffect, useRef } from 'react';
import { cn } from '@/lib/utils';

interface Props {
  /** Live microphone stream — supplied by `useVoiceRecording.stream`. */
  stream: MediaStream | null;
  /** Number of vertical bars. Defaults to 14. */
  bars?: number;
  className?: string;
}

const RESTING_HEIGHT_PCT = 12;
const MIN_ACTIVE_HEIGHT_PCT = 14;
const FFT_SIZE = 64;
const SMOOTHING = 0.7;

export function VoiceCandles({ stream, bars = 14, className }: Props) {
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!stream) {
      // Reset bars to resting state.
      const children = containerRef.current?.children;
      if (children) {
        for (let i = 0; i < children.length; i++) {
          (children[i] as HTMLElement).style.height = `${RESTING_HEIGHT_PCT}%`;
        }
      }
      return;
    }
    const ctx = new (
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext
    )();
    const source = ctx.createMediaStreamSource(stream);
    const analyser = ctx.createAnalyser();
    analyser.fftSize = FFT_SIZE;
    analyser.smoothingTimeConstant = SMOOTHING;
    source.connect(analyser);
    const data = new Uint8Array(analyser.frequencyBinCount);
    let raf = 0;
    let cancelled = false;

    const tick = () => {
      if (cancelled) return;
      analyser.getByteFrequencyData(data);
      const children = containerRef.current?.children;
      if (children) {
        const binsPerBar = Math.max(1, Math.floor(data.length / children.length));
        for (let i = 0; i < children.length; i++) {
          const start = i * binsPerBar;
          const end = Math.min(start + binsPerBar, data.length);
          let sum = 0;
          for (let j = start; j < end; j++) sum += data[j];
          const avg = sum / (end - start); // 0..255
          // Apply a mild gamma to give quiet sounds visible motion
          // without letting loud sounds clip — feels like the
          // ChatGPT viz which is more responsive at low volume.
          const normalized = Math.pow(avg / 255, 0.7);
          const height = MIN_ACTIVE_HEIGHT_PCT + normalized * (100 - MIN_ACTIVE_HEIGHT_PCT);
          (children[i] as HTMLElement).style.height = `${height}%`;
        }
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);

    return () => {
      cancelled = true;
      cancelAnimationFrame(raf);
      try {
        source.disconnect();
      } catch {
        /* noop */
      }
      void ctx.close().catch(() => {
        /* noop — context already closed */
      });
    };
  }, [stream]);

  return (
    <div
      ref={containerRef}
      aria-hidden="true"
      className={cn('inline-flex items-center justify-center gap-[4px] h-8', className)}
    >
      {Array.from({ length: bars }).map((_, i) => (
        <span
          key={i}
          className="block w-[4px] rounded-full bg-current transition-[height] duration-75 ease-out"
          style={{ height: `${RESTING_HEIGHT_PCT}%` }}
        />
      ))}
    </div>
  );
}
