import { Test, TestingModule } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { OpenAiEmbeddingsClient } from './openai-embeddings.client.js';

const FAKE_API_KEY = 'sk-test-fake-key';
const FAKE_MODEL = 'text-embedding-ada-002';

function makeEmbeddingResponse(count: number) {
  return {
    object: 'list',
    data: Array.from({ length: count }, (_, index) => ({
      object: 'embedding',
      embedding: Array(1536).fill(0.1) as number[],
      index,
    })),
    model: FAKE_MODEL,
    usage: { prompt_tokens: count * 10, total_tokens: count * 10 },
  };
}

/** Creates a mock Response that returns JSON body. */
function makeJsonResponse(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    statusText: status === 200 ? 'OK' : 'Error',
    json: () => Promise.resolve(body),
    body: null,
    headers: new Headers(),
    redirected: false,
    type: 'basic' as ResponseType,
    url: '',
    clone: function () {
      return this;
    },
    arrayBuffer: () => Promise.resolve(new ArrayBuffer(0)),
    blob: () => Promise.resolve(new Blob()),
    formData: () => Promise.reject(new Error('not implemented')),
    text: () => Promise.resolve(JSON.stringify(body)),
    bodyUsed: false,
  } as unknown as Response;
}

describe('OpenAiEmbeddingsClient', () => {
  let client: OpenAiEmbeddingsClient;
  let mockFetch: jest.Mock;

  beforeEach(async () => {
    mockFetch = jest.fn();
    globalThis.fetch = mockFetch;

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        OpenAiEmbeddingsClient,
        {
          provide: ConfigService,
          useValue: {
            get: jest.fn((key: string) => {
              if (key === 'OPENAI_API_KEY') return FAKE_API_KEY;
              if (key === 'EMBEDDING_MODEL') return FAKE_MODEL;
              return undefined;
            }),
          },
        },
      ],
    }).compile();

    client = module.get<OpenAiEmbeddingsClient>(OpenAiEmbeddingsClient);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  // ── Basic embedding ───────────────────────────────────────────────────────

  describe('embedMany', () => {
    it('returns an empty array for empty input', async () => {
      const result = await client.embedMany([]);
      expect(result).toEqual([]);
      expect(mockFetch).not.toHaveBeenCalled();
    });

    it('returns one 1536-dim vector per input', async () => {
      const inputs = ['hello world', 'second text'];

      mockFetch.mockResolvedValue(makeJsonResponse(makeEmbeddingResponse(inputs.length)));

      const result = await client.embedMany(inputs);
      expect(result).toHaveLength(2);
      expect(result[0]).toHaveLength(1536);
      expect(result[1]).toHaveLength(1536);
    });

    it('sends Authorization header with Bearer token', async () => {
      mockFetch.mockResolvedValue(makeJsonResponse(makeEmbeddingResponse(1)));

      await client.embedMany(['test']);

      expect(mockFetch).toHaveBeenCalledWith(
        'https://api.openai.com/v1/embeddings',
        expect.objectContaining({
          headers: expect.objectContaining({
            Authorization: `Bearer ${FAKE_API_KEY}`,
          }) as unknown,
        }),
      );
    });

    it('sends the correct model in the request body', async () => {
      mockFetch.mockResolvedValue(makeJsonResponse(makeEmbeddingResponse(1)));

      await client.embedMany(['text']);

      const callArgs = mockFetch.mock.calls[0] as [string, RequestInit];
      const body = JSON.parse(callArgs[1].body as string) as { model: string; input: string[] };
      expect(body.model).toBe(FAKE_MODEL);
    });
  });

  // ── Batching ──────────────────────────────────────────────────────────────

  describe('batching at > 96 inputs', () => {
    it('splits 200 inputs into 3 API calls (batches of 96, 96, 8)', async () => {
      const inputs = Array.from({ length: 200 }, (_, i) => `text ${i}`);

      // First batch: 96
      mockFetch
        .mockResolvedValueOnce(makeJsonResponse(makeEmbeddingResponse(96)))
        // Second batch: 96
        .mockResolvedValueOnce(makeJsonResponse(makeEmbeddingResponse(96)))
        // Third batch: 8
        .mockResolvedValueOnce(makeJsonResponse(makeEmbeddingResponse(8)));

      const result = await client.embedMany(inputs);

      expect(mockFetch).toHaveBeenCalledTimes(3);
      expect(result).toHaveLength(200);
      for (const emb of result) {
        expect(emb).toHaveLength(1536);
      }
    });

    it('handles exactly 96 inputs in a single batch', async () => {
      const inputs = Array.from({ length: 96 }, (_, i) => `text ${i}`);

      mockFetch.mockResolvedValue(makeJsonResponse(makeEmbeddingResponse(96)));

      const result = await client.embedMany(inputs);
      expect(mockFetch).toHaveBeenCalledTimes(1);
      expect(result).toHaveLength(96);
    });
  });

  // ── Error handling ────────────────────────────────────────────────────────

  describe('error handling', () => {
    it('throws InternalServerErrorException on non-200 response', async () => {
      mockFetch.mockResolvedValue(makeJsonResponse({ error: { message: 'Rate limited' } }, 429));

      await expect(client.embedMany(['some text'])).rejects.toMatchObject({
        response: { code: 'embedding_api_error' },
      });
    });

    it('throws InternalServerErrorException on fetch network error', async () => {
      mockFetch.mockRejectedValue(new Error('Network failure'));

      await expect(client.embedMany(['text'])).rejects.toMatchObject({
        response: { code: 'embedding_request_failed' },
      });
    });
  });
});
