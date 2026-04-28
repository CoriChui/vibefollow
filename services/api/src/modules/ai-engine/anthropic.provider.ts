/**
 * NestJS provider that constructs the Anthropic SDK client.
 *
 * Pattern mirrors OpenAiEmbeddingsClient: reads the API key from the
 * validated Env via ConfigService so that process.env is never accessed
 * directly.
 */

import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Anthropic from '@anthropic-ai/sdk';
import type { Env } from '@ai-revenue-manager/shared';

export const ANTHROPIC_CLIENT = Symbol('ANTHROPIC_CLIENT');

@Injectable()
export class AnthropicProvider {
  private readonly client: Anthropic;

  constructor(private readonly config: ConfigService<Env, true>) {
    this.client = new Anthropic({
      apiKey: this.config.get('ANTHROPIC_API_KEY', { infer: true }),
    });
  }

  getClient(): Anthropic {
    return this.client;
  }
}
