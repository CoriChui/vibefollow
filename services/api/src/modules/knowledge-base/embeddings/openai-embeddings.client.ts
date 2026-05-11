import { Injectable, Logger, InternalServerErrorException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '@ai-revenue-manager/shared';

const BATCH_SIZE = 96;
const OPENAI_EMBEDDINGS_URL = 'https://api.openai.com/v1/embeddings';
const EXPECTED_DIMENSIONS = 1536;

interface OpenAiEmbeddingResponse {
  data: Array<{ embedding: number[]; index: number }>;
  model: string;
}

@Injectable()
export class OpenAiEmbeddingsClient {
  private readonly logger = new Logger(OpenAiEmbeddingsClient.name);
  private readonly apiKey: string;
  private readonly model: string;

  constructor(private readonly config: ConfigService<Env, true>) {
    this.apiKey = this.config.get('OPENAI_API_KEY', { infer: true });
    this.model = this.config.get('EMBEDDING_MODEL', { infer: true });
  }

  /**
   * Embeds an array of texts using the configured OpenAI embedding model
   * (`EMBEDDING_MODEL` env, default `text-embedding-3-small`).
   *
   * Batches requests at up to 96 inputs per API call. Returns one 1536-dim
   * vector per input in the same order — the dimensionality contract is
   * enforced on the response so a mis-configured model fails loudly rather
   * than silently corrupting the index.
   */
  async embedMany(texts: string[]): Promise<number[][]> {
    if (texts.length === 0) return [];

    const results: Array<{ index: number; embedding: number[] }> = [];

    for (let i = 0; i < texts.length; i += BATCH_SIZE) {
      const batch = texts.slice(i, i + BATCH_SIZE);
      const batchEmbeddings = await this.embedBatch(batch);
      batchEmbeddings.forEach((embedding, batchIdx) => {
        results.push({ index: i + batchIdx, embedding });
      });
    }

    // Restore original order
    results.sort((a, b) => a.index - b.index);
    return results.map((r) => r.embedding);
  }

  private async embedBatch(inputs: string[]): Promise<number[][]> {
    let response: Response;
    try {
      response = await fetch(OPENAI_EMBEDDINGS_URL, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ model: this.model, input: inputs }),
      });
    } catch (err) {
      // Log error WITHOUT the request payload (no API key, no inputs text)
      this.logger.error({ error: String(err) }, 'OpenAI embeddings request failed');
      throw new InternalServerErrorException({
        code: 'embedding_request_failed',
        message: 'Failed to call embeddings API',
      });
    }

    if (!response.ok) {
      const statusText = response.statusText;
      const status = response.status;
      // Log without payload
      this.logger.error({ status, statusText }, 'OpenAI embeddings API returned non-200');
      throw new InternalServerErrorException({
        code: 'embedding_api_error',
        message: `Embeddings API returned ${status}`,
      });
    }

    const body = (await response.json()) as OpenAiEmbeddingResponse;

    const sorted = [...body.data].sort((a, b) => a.index - b.index);
    const embeddings = sorted.map((d) => d.embedding);

    // Validate dimensions
    for (const emb of embeddings) {
      if (emb.length !== EXPECTED_DIMENSIONS) {
        throw new InternalServerErrorException({
          code: 'embedding_dimension_mismatch',
          message: `Expected ${EXPECTED_DIMENSIONS}-dim vector, got ${emb.length}`,
        });
      }
    }

    return embeddings;
  }
}
