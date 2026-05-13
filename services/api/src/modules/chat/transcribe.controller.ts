/**
 * ChatTranscribeController — POST /api/chat/transcribe
 *
 * Accepts a multipart upload (`audio` field) of MediaRecorder-captured
 * speech and streams a transcript back to the browser as Server-Sent
 * Events. Authed founders only.
 *
 * SSE event format:
 *   event: delta
 *   data: {"delta":"…"}
 *
 *   event: done
 *   data: {"text":"full transcript"}
 *
 *   event: error
 *   data: {"message":"…"}
 *
 * The browser's `useServerDictation` hook parses these three event kinds.
 */

import { Controller, Post, Req, Res, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Request, Response } from 'express';
import { CurrentFounder } from '../auth/decorators/current-founder.decorator.js';
import { ChatTranscribeService } from './transcribe.service.js';

/** ~25 MB — matches the buffer cap in the service, plus a little slack for
 *  multipart boundary overhead. Anything larger gets rejected by multer
 *  before the service ever sees it. */
const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;

@Controller('chat')
export class ChatTranscribeController {
  constructor(private readonly transcribe: ChatTranscribeService) {}

  @Post('transcribe')
  @UseInterceptors(FileInterceptor('audio', { limits: { fileSize: MAX_UPLOAD_BYTES } }))
  async stream(
    @CurrentFounder() _founder: { id: string },
    @UploadedFile() file: Express.Multer.File | undefined,
    @Req() _req: Request,
    @Res() res: Response,
  ): Promise<void> {
    // Wire SSE response headers up front. Once we start flushing chunks
    // we cannot change the status code or content-type, so any pre-stream
    // error must throw BEFORE the first .write().
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    // Disable proxy buffering — relevant in production behind nginx.
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    const send = (event: string, data: Record<string, unknown>) => {
      if (res.writableEnded) return;
      res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    };

    if (!file) {
      send('error', { message: 'No audio provided.' });
      res.end();
      return;
    }

    try {
      await this.transcribe.transcribeStreaming(file, {
        onDelta: (delta) => send('delta', { delta }),
        onError: (message) => send('error', { message }),
        onDone: (text) => send('done', { text }),
      });
    } catch (err) {
      // BadRequestException or anything else thrown by the service before
      // the upstream stream starts. Surface as a single SSE error event so
      // the browser side stays on one happy-path code path.
      const message = err instanceof Error ? err.message : 'Transcription failed.';
      send('error', { message });
    } finally {
      res.end();
    }
  }
}
