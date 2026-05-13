/**
 * ChatTranscribeService unit tests.
 *
 * Verifies the SSE parser handles OpenAI's `transcript.text.delta` and
 * `transcript.text.done` events correctly, surfaces upstream errors as
 * onError handler calls, and rejects empty / oversized uploads before
 * even hitting the network.
 */

import { Test, TestingModule } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { BadRequestException } from '@nestjs/common';
import { ChatTranscribeService } from './transcribe.service.js';

function makeSseBody(
  events: Array<{ event: string; data: Record<string, unknown> }>,
): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  return new ReadableStream<Uint8Array>({
    start(controller) {
      for (const e of events) {
        controller.enqueue(
          encoder.encode(`event: ${e.event}\ndata: ${JSON.stringify(e.data)}\n\n`),
        );
      }
      controller.close();
    },
  });
}

function makeFile(size: number, mimetype = 'audio/webm'): Express.Multer.File {
  return {
    buffer: Buffer.alloc(size, 0xab),
    size,
    mimetype,
    originalname: 'speech.webm',
    fieldname: 'audio',
    encoding: '7bit',
    stream: null as unknown as Express.Multer.File['stream'],
    destination: '',
    filename: '',
    path: '',
  };
}

describe('ChatTranscribeService', () => {
  let service: ChatTranscribeService;
  let fetchSpy: jest.SpyInstance;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ChatTranscribeService,
        { provide: ConfigService, useValue: { get: () => 'test-openai-key' } },
      ],
    }).compile();
    service = module.get(ChatTranscribeService);
    fetchSpy = jest.spyOn(globalThis, 'fetch');
  });

  afterEach(() => {
    fetchSpy.mockRestore();
  });

  it('rejects an empty audio upload before hitting the network', async () => {
    const handlers = { onDelta: jest.fn(), onError: jest.fn(), onDone: jest.fn() };
    await expect(service.transcribeStreaming(makeFile(0), handlers)).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('rejects an oversized audio upload before hitting the network', async () => {
    const handlers = { onDelta: jest.fn(), onError: jest.fn(), onDone: jest.fn() };
    await expect(
      service.transcribeStreaming(makeFile(40 * 1024 * 1024), handlers),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('emits a delta for each SSE delta event and a done event with the final text', async () => {
    // Matches the wire format OpenAI actually returns: event type lives in
    // the JSON `data.type` field, not the SSE `event:` header.
    fetchSpy.mockResolvedValue({
      ok: true,
      status: 200,
      body: makeSseBody([
        { event: 'message', data: { type: 'transcript.text.delta', delta: 'hello ' } },
        { event: 'message', data: { type: 'transcript.text.delta', delta: 'world' } },
        { event: 'message', data: { type: 'transcript.text.done', text: 'hello world' } },
      ]),
    });

    const handlers = { onDelta: jest.fn(), onError: jest.fn(), onDone: jest.fn() };
    await service.transcribeStreaming(makeFile(1024), handlers);

    expect(handlers.onDelta).toHaveBeenNthCalledWith(1, 'hello ');
    expect(handlers.onDelta).toHaveBeenNthCalledWith(2, 'world');
    expect(handlers.onDone).toHaveBeenCalledWith('hello world');
    expect(handlers.onError).not.toHaveBeenCalled();
  });

  it('reports a useful error when OpenAI returns 401', async () => {
    fetchSpy.mockResolvedValue({
      ok: false,
      status: 401,
      text: jest.fn().mockResolvedValue('Invalid API key'),
    });

    const handlers = { onDelta: jest.fn(), onError: jest.fn(), onDone: jest.fn() };
    await service.transcribeStreaming(makeFile(1024), handlers);

    expect(handlers.onError).toHaveBeenCalledWith(expect.stringContaining('OPENAI_API_KEY'));
    expect(handlers.onDone).not.toHaveBeenCalled();
  });

  it('reports a network error when fetch itself throws', async () => {
    fetchSpy.mockRejectedValue(new Error('socket hang up'));

    const handlers = { onDelta: jest.fn(), onError: jest.fn(), onDone: jest.fn() };
    await service.transcribeStreaming(makeFile(1024), handlers);

    expect(handlers.onError).toHaveBeenCalledWith(expect.stringContaining('Network error'));
    expect(handlers.onDone).not.toHaveBeenCalled();
  });
});
