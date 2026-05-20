/**
 * VoiceFineTuneService — analyzes a corpus of the founder's past sent
 * emails and extracts a structured voice profile that gets injected into
 * the autopilot draft prompt.
 *
 * Trigger: founder uploads a CSV at /projects/:projectId/voice/upload.
 * Plan gate: Scale tier ("Custom voice fine-tuning" feature). Lower tiers
 * fall back to the generic Claude voice + the per-project BrandProfile
 * voice tokens already in place.
 *
 * Cost: one Sonnet call per fine-tune, ~$0.02 per founder per pass.
 *
 * Output shape (stored on BrandProfile.voiceFineTune):
 *   {
 *     register: 'casual' | 'neutral' | 'formal',
 *     avgSentenceWords: number,    // rounded
 *     openers: string[],           // common opening phrases (e.g. "Hey,", "Hi {name},")
 *     signoffs: string[],          // common signoffs (e.g. "Cheers", "Best,")
 *     idioms: string[],            // distinctive phrases the founder uses
 *     punctuation: {
 *       emDashHabit: 'low' | 'medium' | 'high',
 *       exclamationHabit: 'low' | 'medium' | 'high',
 *       parentheticalHabit: 'low' | 'medium' | 'high',
 *     },
 *     dosAndDonts: { dos: string[], donts: string[] },
 *     summary: string,             // 1-2 sentence prose summary for the prompt
 *   }
 */

import { Injectable, Logger } from '@nestjs/common';
import type Anthropic from '@anthropic-ai/sdk';
import { parseEnv } from '@ai-revenue-manager/shared';
import { AnthropicProvider } from '../ai-engine/anthropic.provider.js';

export interface VoiceFineTuneProfile {
  register: 'casual' | 'neutral' | 'formal';
  avgSentenceWords: number;
  openers: string[];
  signoffs: string[];
  idioms: string[];
  punctuation: {
    emDashHabit: 'low' | 'medium' | 'high';
    exclamationHabit: 'low' | 'medium' | 'high';
    parentheticalHabit: 'low' | 'medium' | 'high';
  };
  dosAndDonts: { dos: string[]; donts: string[] };
  summary: string;
}

export interface CorpusSample {
  subject: string;
  body: string;
}

@Injectable()
export class VoiceFineTuneService {
  private readonly logger = new Logger(VoiceFineTuneService.name);

  constructor(private readonly anthropicProvider: AnthropicProvider) {}

  /**
   * Analyzes a corpus of past emails and returns a structured voice
   * profile. Throws if the corpus is empty or all analysis attempts
   * fail; caller surfaces the error to the founder.
   *
   * Caller is expected to truncate / sample the corpus before passing
   * (recommend 20-50 emails, ~5KB each = ~100-250 KB total prompt).
   */
  async analyzeCorpus(corpus: CorpusSample[]): Promise<VoiceFineTuneProfile> {
    if (corpus.length === 0) {
      throw new Error('voice-fine-tune: corpus is empty');
    }

    const env = parseEnv(process.env);
    const model = env.ANTHROPIC_DRAFT_MODEL; // Sonnet — better at style extraction
    const client = this.anthropicProvider.getClient();

    const corpusText = corpus
      .map((c, i) => `--- Email ${i + 1} ---\nSubject: ${c.subject}\n\n${c.body}`)
      .join('\n\n');

    const system =
      "You analyze a founder's past sent emails to extract their writing voice. " +
      'Output strict JSON matching the schema below. No prose, no preamble. ' +
      'Focus on PATTERNS, not content. Be specific: idioms must be distinctive ' +
      'phrases this founder actually used, not generic business language.';

    const schemaPrompt = `Schema (return JSON exactly matching this shape):
{
  "register": "casual" | "neutral" | "formal",
  "avgSentenceWords": <integer 5-30>,
  "openers": [<3-6 distinct opening phrases>],
  "signoffs": [<2-4 distinct signoff phrases>],
  "idioms": [<3-8 distinctive phrases this founder reuses>],
  "punctuation": {
    "emDashHabit": "low" | "medium" | "high",
    "exclamationHabit": "low" | "medium" | "high",
    "parentheticalHabit": "low" | "medium" | "high"
  },
  "dosAndDonts": {
    "dos": [<3-5 do-this-when-writing-as-them rules>],
    "donts": [<2-4 avoid-this rules>]
  },
  "summary": "<one-or-two sentence prose summary suitable for injecting into another LLM prompt>"
}`;

    const userPrompt = `${schemaPrompt}\n\nCorpus (${corpus.length} emails):\n\n${corpusText}`;

    let response: Anthropic.Messages.Message;
    try {
      response = await client.messages.create({
        model,
        max_tokens: 1500,
        system,
        messages: [{ role: 'user', content: userPrompt }],
      });
    } catch (err) {
      this.logger.error({ err }, 'voice-fine-tune: Anthropic call failed');
      throw new Error(
        `voice-fine-tune: LLM call failed: ${err instanceof Error ? err.message : String(err)}`,
      );
    }

    const block = response.content[0];
    if (!block || block.type !== 'text') {
      throw new Error('voice-fine-tune: model returned non-text block');
    }
    const stripped = block.text
      .replace(/^```(?:json)?\s*\n?/, '')
      .replace(/\n?```\s*$/, '')
      .trim();

    let parsed: unknown;
    try {
      parsed = JSON.parse(stripped);
    } catch {
      this.logger.error({ raw: stripped.slice(0, 500) }, 'voice-fine-tune: JSON parse failed');
      throw new Error('voice-fine-tune: model returned invalid JSON');
    }

    const profile = this.validateProfile(parsed);
    return profile;
  }

  /**
   * Minimal validator + sanitizer. Anything missing falls back to neutral
   * defaults so a partially-malformed response doesn't blow up the upload.
   * We're not paranoid about every field — the prompt is permissive.
   */
  private validateProfile(raw: unknown): VoiceFineTuneProfile {
    if (raw === null || typeof raw !== 'object') {
      throw new Error('voice-fine-tune: response is not an object');
    }
    const r = raw as Record<string, unknown>;

    const register = ['casual', 'neutral', 'formal'].includes(r.register as string)
      ? (r.register as VoiceFineTuneProfile['register'])
      : 'neutral';

    const habitLevels = ['low', 'medium', 'high'] as const;
    const safeHabit = (v: unknown): 'low' | 'medium' | 'high' =>
      habitLevels.includes(v as 'low') ? (v as 'low' | 'medium' | 'high') : 'medium';

    const punctuation = (r.punctuation as Record<string, unknown> | undefined) ?? {};
    const dosAndDonts = (r.dosAndDonts as Record<string, unknown> | undefined) ?? {};

    return {
      register,
      avgSentenceWords: Math.max(5, Math.min(30, Math.round((r.avgSentenceWords as number) ?? 15))),
      openers: this.toStringArray(r.openers).slice(0, 6),
      signoffs: this.toStringArray(r.signoffs).slice(0, 4),
      idioms: this.toStringArray(r.idioms).slice(0, 8),
      punctuation: {
        emDashHabit: safeHabit(punctuation.emDashHabit),
        exclamationHabit: safeHabit(punctuation.exclamationHabit),
        parentheticalHabit: safeHabit(punctuation.parentheticalHabit),
      },
      dosAndDonts: {
        dos: this.toStringArray(dosAndDonts.dos).slice(0, 5),
        donts: this.toStringArray(dosAndDonts.donts).slice(0, 4),
      },
      summary:
        typeof r.summary === 'string' && r.summary.length > 0
          ? r.summary.slice(0, 500)
          : 'Writes in a neutral, professional tone.',
    };
  }

  private toStringArray(v: unknown): string[] {
    if (!Array.isArray(v)) return [];
    return v.filter((x): x is string => typeof x === 'string' && x.length > 0).map((s) => s.trim());
  }

  /**
   * Renders the voice profile into a compact prompt block to inject into
   * the autopilot draft prompt. Skip-friendly: returns empty string when
   * `profile` is null so the caller doesn't have to null-check the splice.
   */
  static renderForPrompt(profile: VoiceFineTuneProfile | null): string {
    if (!profile) return '';
    const lines = [
      '## Founder voice (write in this style)',
      profile.summary,
      `- Register: ${profile.register}`,
      `- Average sentence length: ~${profile.avgSentenceWords} words`,
      `- Common openers: ${profile.openers.join(' / ')}`,
      `- Common signoffs: ${profile.signoffs.join(' / ')}`,
      profile.idioms.length > 0 ? `- Phrases they use: ${profile.idioms.join(' / ')}` : '',
      `- Em-dash habit: ${profile.punctuation.emDashHabit}`,
      profile.dosAndDonts.dos.length > 0 ? `- DO: ${profile.dosAndDonts.dos.join('; ')}` : '',
      profile.dosAndDonts.donts.length > 0
        ? `- DON'T: ${profile.dosAndDonts.donts.join('; ')}`
        : '',
    ].filter(Boolean);
    return lines.join('\n');
  }
}
