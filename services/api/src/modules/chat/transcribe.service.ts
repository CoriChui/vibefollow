/**
 * ChatTranscribeService — forwards captured browser audio to OpenAI's
 * `gpt-4o-transcribe` model and streams the resulting transcript back to
 * the caller as Server-Sent Events.
 *
 * Why server-side STT instead of the browser's Web Speech API:
 *   - Works in Firefox (Web Speech does not).
 *   - Language is auto-detected by the model, so we don't need a picker.
 *   - Accuracy is notably better, especially on non-English speech.
 *
 * Why streaming:
 *   - The founder sees their words appear live, not after a 2-3 second
 *     wait. Same UX guarantee as the Web Speech path it replaces.
 *
 * Cost: gpt-4o-transcribe is $0.006/min — same as Whisper. No additional
 * env vars; reuses the existing OPENAI_API_KEY.
 */

import { Injectable, Logger, BadRequestException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '@ai-revenue-manager/shared';

const OPENAI_TRANSCRIPTIONS_URL = 'https://api.openai.com/v1/audio/transcriptions';
const MODEL = 'gpt-4o-transcribe';
/** Hard cap on the inbound audio blob. 20 MB ≈ 25 min of Opus @ 96kbps —
 *  comfortably more than any chat-message dictation. Keeps a runaway upload
 *  from filling memory. */
const MAX_AUDIO_BYTES = 20 * 1024 * 1024;

export interface TranscribeStreamHandlers {
  /** A partial transcript chunk arrived. `delta` is the new text only. */
  onDelta: (delta: string) => void;
  /** Server-side error from OpenAI or the upstream network. */
  onError: (message: string) => void;
  /** The transcription finished cleanly. `text` is the full final string. */
  onDone: (text: string) => void;
}

@Injectable()
export class ChatTranscribeService {
  private readonly logger = new Logger(ChatTranscribeService.name);
  private readonly apiKey: string;

  constructor(config: ConfigService<Env, true>) {
    this.apiKey = config.get('OPENAI_API_KEY', { infer: true });
  }

  /**
   * Forward an audio Buffer to OpenAI gpt-4o-transcribe with stream=true.
   * Parses the SSE response in-flight and surfaces each delta + the final
   * text via the supplied handlers.
   */
  async transcribeStreaming(
    file: Express.Multer.File,
    handlers: TranscribeStreamHandlers,
  ): Promise<void> {
    if (!file || !file.buffer || file.buffer.length === 0) {
      throw new BadRequestException({
        errors: [{ code: 'audio_missing', message: 'No audio provided.' }],
      });
    }
    if (file.size > MAX_AUDIO_BYTES) {
      throw new BadRequestException({
        errors: [
          {
            code: 'audio_too_large',
            message: `Audio exceeds ${MAX_AUDIO_BYTES / 1024 / 1024} MB limit.`,
          },
        ],
      });
    }

    // Build the multipart body manually using the Web FormData / Blob API —
    // available on Node 20+ and matches the body shape OpenAI expects.
    const blob = new Blob([file.buffer], {
      type: file.mimetype || 'audio/webm',
    });
    const form = new FormData();
    form.append('file', blob, file.originalname || 'speech.webm');
    form.append('model', MODEL);
    form.append('stream', 'true');
    form.append('response_format', 'json');

    let response: Response;
    try {
      response = await fetch(OPENAI_TRANSCRIPTIONS_URL, {
        method: 'POST',
        headers: { Authorization: `Bearer ${this.apiKey}` },
        body: form,
      });
    } catch (err) {
      this.logger.error({ err }, 'OpenAI transcriptions fetch failed');
      handlers.onError('Network error reaching the transcription provider.');
      return;
    }

    if (!response.ok || !response.body) {
      const detail = await response.text().catch(() => '');
      this.logger.error(
        { status: response.status, detail: detail.slice(0, 500) },
        'OpenAI transcriptions returned non-OK',
      );
      handlers.onError(
        response.status === 401
          ? 'Transcription provider auth failed (check OPENAI_API_KEY).'
          : `Transcription provider returned ${response.status}.`,
      );
      return;
    }

    // Stream the SSE response. OpenAI encodes the event kind inside the
    // JSON `data` payload's `type` field — it does NOT use the standard
    // SSE `event:` header. Verified by curling the live endpoint:
    //   data: {"type":"transcript.text.delta","delta":"비"}
    //   data: {"type":"transcript.text.done","text":"비실습"}
    //   data: [DONE]
    // We parse incrementally so the first delta lands in the founder's
    // preview within ~200ms of speech ending.
    const reader = response.body.getReader();
    const decoder = new TextDecoder('utf-8');
    let buffer = '';
    let fullText = '';

    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        // Normalise CRLF → LF up-front. OpenAI's audio transcriptions
        // endpoint emits `\r\n\r\n` between events; the chat-completions
        // endpoint uses `\n\n`. Normalising lets the same parser handle
        // either, and means the `\n\n` separator scan downstream stays
        // simple.
        buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, '\n');

        // SSE events are separated by `\n\n`. Pull one event at a time.
        let separatorIdx: number;
        while ((separatorIdx = buffer.indexOf('\n\n')) !== -1) {
          const rawEvent = buffer.slice(0, separatorIdx);
          buffer = buffer.slice(separatorIdx + 2);
          const parsed = parseSseEvent(rawEvent);
          if (!parsed) continue;
          const kind = parsed.data.type ?? parsed.event;
          if (kind === 'transcript.text.delta' && typeof parsed.data.delta === 'string') {
            handlers.onDelta(parsed.data.delta);
          } else if (kind === 'transcript.text.done' && typeof parsed.data.text === 'string') {
            fullText = parsed.data.text;
          }
        }
      }
    } catch (err) {
      this.logger.error({ err }, 'SSE parse loop failed');
      handlers.onError('Transcription stream interrupted.');
      return;
    }

    handlers.onDone(fullText);
  }
}

/** Parse one SSE event block. Returns null when the block is comment-only
 *  or otherwise unparseable. Tolerates multiple `data:` lines per event. */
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
  const payload = dataLines.join('\n');
  if (payload === '[DONE]') return null;
  try {
    return { event: eventName, data: JSON.parse(payload) as Record<string, unknown> };
  } catch {
    return null;
  }
}
