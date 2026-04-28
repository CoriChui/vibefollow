/**
 * Thin embeddings adapter for the AI-engine module.
 *
 * The OpenAiEmbeddingsClient inside the knowledge-base module is not exported
 * from the knowledge-base barrel (by design — it is an internal implementation
 * detail of that module).  Rather than duplicating the ada-002 logic, this
 * adapter delegates to the same HTTP contract: POST /v1/embeddings with
 * model=EMBEDDING_MODEL.  The call shape is intentionally identical to
 * OpenAiEmbeddingsClient.embedMany so that tests can verify parity.
 *
 * If a future release exports an embeddings service from the knowledge-base
 * barrel, delete this file and import from there instead.
 */

import { Injectable, Logger, InternalServerErrorException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '@ai-revenue-manager/shared';

const OPENAI_EMBEDDINGS_URL = 'https://api.openai.com/v1/embeddings';
const EXPECTED_DIMENSIONS = 1536;

interface OpenAiEmbeddingResponse {
  data: Array<{ embedding: number[]; index: number }>;
  model: string;
}

@Injectable()
export class EmbeddingAdapter {
  private readonly logger = new Logger(EmbeddingAdapter.name);
  private readonly apiKey: string;
  private readonly model: string;

  constructor(private readonly config: ConfigService<Env, true>) {
    this.apiKey = this.config.get('OPENAI_API_KEY', { infer: true });
    this.model = this.config.get('EMBEDDING_MODEL', { infer: true });
  }

  /**
   * Embeds a single text string and returns the 1536-dim vector.
   * Delegates to the same OpenAI ada-002 endpoint as OpenAiEmbeddingsClient.
   */
  async embedOne(text: string): Promise<number[]> {
    let response: Response;
    try {
      response = await fetch(OPENAI_EMBEDDINGS_URL, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ model: this.model, input: [text] }),
      });
    } catch (err) {
      this.logger.error({ error: String(err) }, 'OpenAI embeddings request failed');
      throw new InternalServerErrorException({
        code: 'embedding_request_failed',
        message: 'Failed to call embeddings API',
      });
    }

    if (!response.ok) {
      const status = response.status;
      const statusText = response.statusText;
      this.logger.error({ status, statusText }, 'OpenAI embeddings API returned non-200');
      throw new InternalServerErrorException({
        code: 'embedding_api_error',
        message: `Embeddings API returned ${status}`,
      });
    }

    const body = (await response.json()) as OpenAiEmbeddingResponse;
    const embedding = body.data[0]?.embedding;

    if (!embedding) {
      throw new InternalServerErrorException({
        code: 'embedding_missing',
        message: 'Embeddings API returned no data',
      });
    }

    if (embedding.length !== EXPECTED_DIMENSIONS) {
      throw new InternalServerErrorException({
        code: 'embedding_dimension_mismatch',
        message: `Expected ${EXPECTED_DIMENSIONS}-dim vector, got ${embedding.length}`,
      });
    }

    return embedding;
  }
}
