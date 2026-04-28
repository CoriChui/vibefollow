/**
 * ToneAnthropicProvider — module-local Anthropic SDK client for the reply-handling module.
 *
 * Mirrors services/api/src/modules/ai-engine/anthropic.provider.ts but is intentionally
 * kept local to avoid cross-module coupling. Uses the same ANTHROPIC_API_KEY and
 * ANTHROPIC_DRAFT_MODEL env vars — no new env vars are introduced.
 */

import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Anthropic from '@anthropic-ai/sdk';
import type { Env } from '@ai-revenue-manager/shared';

@Injectable()
export class ToneAnthropicProvider {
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
