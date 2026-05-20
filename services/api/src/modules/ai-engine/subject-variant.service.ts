/**
 * SubjectVariantService — generates a single alternative subject line
 * for an already-composed draft. Used by the draft orchestrator when
 * the founder's plan permits A/B subject-line testing (Growing+).
 *
 * Cost: one Haiku call per Growing+ draft, ~50-80 output tokens. At
 * Haiku 4.5's $1/MTok output, that's ~$0.00006 per draft — negligible
 * even at scale.
 *
 * Failure mode: returns null on any error. The caller stores null in
 * draft.subjectAlt; the send orchestrator falls back to the primary
 * subject for 100% of recipients (no variant tracking) — degrades
 * gracefully into the non-A/B path.
 */

import { Injectable, Logger } from '@nestjs/common';
import Anthropic from '@anthropic-ai/sdk';
import { parseEnv } from '@ai-revenue-manager/shared';
import { AnthropicProvider } from './anthropic.provider.js';

@Injectable()
export class SubjectVariantService {
  private readonly logger = new Logger(SubjectVariantService.name);

  constructor(private readonly anthropicProvider: AnthropicProvider) {}

  /**
   * Returns an alternative subject distinct from `primarySubject` for the
   * same email body, or null on failure / when the model returns a
   * duplicate.
   */
  async generateAlternative(input: {
    primarySubject: string;
    bodyText: string | null;
    triggerRule: string;
  }): Promise<string | null> {
    const env = parseEnv(process.env);
    const model = env.ANTHROPIC_CHAT_MODEL;
    const client = this.anthropicProvider.getClient();

    const system =
      'You write alternative email subject lines for A/B testing. ' +
      'Given the primary subject + the email body + the trigger context, ' +
      'produce ONE alternative subject that takes a meaningfully different ' +
      'angle (different hook, different psychological lever) than the primary. ' +
      'Output ONLY the alternative subject string. No quotes, no preamble, ' +
      'no explanation. Maximum 80 characters.';

    const userPrompt =
      `Primary subject: ${input.primarySubject}\n` +
      `Trigger: ${input.triggerRule}\n\n` +
      `Body:\n${(input.bodyText ?? '').slice(0, 2000)}`;

    let response: Anthropic.Messages.Message;
    try {
      response = await client.messages.create({
        model,
        max_tokens: 120,
        system,
        messages: [{ role: 'user', content: userPrompt }],
      });
    } catch (err) {
      this.logger.warn({ err }, 'subject-variant: Anthropic call failed');
      return null;
    }

    const block = response.content[0];
    if (!block || block.type !== 'text') {
      this.logger.warn({ blockType: block?.type }, 'subject-variant: non-text response');
      return null;
    }
    const alt = block.text
      .trim()
      // Strip wrapping quotes the model sometimes adds despite the prompt
      .replace(/^["'`]+|["'`]+$/g, '')
      .trim();

    if (alt.length === 0) return null;
    if (alt.length > 200) return null; // sanity bound
    if (alt.toLowerCase() === input.primarySubject.toLowerCase()) {
      this.logger.log('subject-variant: alt duplicates primary, returning null');
      return null;
    }
    return alt;
  }
}
