/**
 * CsvColumnMapperService — uses Claude Haiku to suggest a column mapping
 * for an uploaded CSV. The founder still gets to review and edit the
 * result in the wizard; the AI just removes the friction of inferring
 * "Email Address" → email or "Created" → signup_at.
 *
 * Why Haiku: this is a single low-stakes inference task per import. Each
 * call sends the header row + ~10 sample rows (typically <2 KB of input,
 * <300 tokens of output), well under $0.001 per import. We bound it
 * with an 8s timeout — a mapper outage must never block the import flow,
 * the wizard falls back to a blank mapping in that case.
 */

import { Inject, Injectable, Logger } from '@nestjs/common';
import type Anthropic from '@anthropic-ai/sdk';
import { CSV_CANONICAL_FIELDS, type CsvColumnMapping } from '@ai-revenue-manager/shared';
import { ANTHROPIC_CLIENT } from '../ai-engine/anthropic.provider.js';

const MAPPER_MODEL = 'claude-haiku-4-5-20251001';
const MAX_TOKENS = 600;
const TIMEOUT_MS = 8_000;

const SYSTEM_PROMPT = `You are mapping a CSV's column headers to a fixed set of canonical user fields used by a SaaS lifecycle email tool.

Canonical fields (you may map at most one CSV header to each):
- email             — the user's email address
- external_user_id  — the customer's stable ID in their own backend (NOT our internal UUID)
- signup_at         — when the user signed up (ISO 8601 or any common date format)
- timezone          — IANA timezone string (e.g. "America/New_York")
- first_name        — the user's first/given name
- last_name         — the user's last/family name

Rules:
1. Map ONLY headers that clearly belong to a canonical field. When in doubt, leave it for traits.
2. Any header you do NOT map to a canonical field goes into the "traits" array — those columns are stored as JSON on the user record (plan, country, role, etc.).
3. Every header must end up in exactly ONE place: a canonical field OR the traits array. Never both.
4. If no header fits a canonical field, set it to null.
5. Headers may be in any language. Use sample row values to disambiguate when headers are ambiguous (e.g. "Date" could be signup_at or could be something else — peek at the values).

You MUST call the propose_csv_mapping tool exactly once with your proposal.`;

const TOOL: Anthropic.Tool = {
  name: 'propose_csv_mapping',
  description:
    'Return a mapping from CSV headers to canonical user fields, with overflow headers as traits.',
  input_schema: {
    type: 'object',
    required: [
      'email',
      'external_user_id',
      'signup_at',
      'timezone',
      'first_name',
      'last_name',
      'traits',
    ],
    properties: {
      email: { type: ['string', 'null'] },
      external_user_id: { type: ['string', 'null'] },
      signup_at: { type: ['string', 'null'] },
      timezone: { type: ['string', 'null'] },
      first_name: { type: ['string', 'null'] },
      last_name: { type: ['string', 'null'] },
      traits: {
        type: 'array',
        items: { type: 'string' },
        description: 'CSV headers that should be folded into TrackedUser.traits as a JSON object.',
      },
    },
  },
};

@Injectable()
export class CsvColumnMapperService {
  private readonly logger = new Logger(CsvColumnMapperService.name);

  constructor(@Inject(ANTHROPIC_CLIENT) private readonly anthropic: Anthropic) {}

  /**
   * Suggest a mapping for the given headers + sample rows.
   * Throws on hard failures (network error, model returned no tool_use,
   * invalid mapping shape). The caller (`ImportsService.create`) catches
   * and degrades to a blank mapping when this throws.
   */
  async suggest(
    headers: readonly string[],
    sampleRows: readonly string[][],
  ): Promise<CsvColumnMapping> {
    const userMessage = this.buildUserMessage(headers, sampleRows);

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    try {
      const response = await this.anthropic.messages.create(
        {
          model: MAPPER_MODEL,
          max_tokens: MAX_TOKENS,
          system: SYSTEM_PROMPT,
          tools: [TOOL],
          tool_choice: { type: 'tool', name: 'propose_csv_mapping' },
          messages: [{ role: 'user', content: userMessage }],
        },
        { signal: controller.signal },
      );
      const toolBlock = response.content.find(
        (b): b is Anthropic.ToolUseBlock =>
          b.type === 'tool_use' && b.name === 'propose_csv_mapping',
      );
      if (!toolBlock) {
        throw new Error('mapper returned no tool_use block');
      }
      return this.normalize(toolBlock.input, headers);
    } finally {
      clearTimeout(timer);
    }
  }

  private buildUserMessage(headers: readonly string[], sampleRows: readonly string[][]): string {
    const headerLine = `CSV headers (in order): ${JSON.stringify(headers)}`;
    const rowsBlock =
      sampleRows.length === 0
        ? '(no sample rows — header-only CSV)'
        : sampleRows
            .map((row, i) => {
              const obj: Record<string, string> = {};
              for (let h = 0; h < headers.length; h++) {
                obj[headers[h]] = row[h] ?? '';
              }
              return `Row ${i + 1}: ${JSON.stringify(obj)}`;
            })
            .join('\n');
    return `${headerLine}\n\nSample rows:\n${rowsBlock}\n\nCall propose_csv_mapping with your best mapping.`;
  }

  private normalize(raw: unknown, headers: readonly string[]): CsvColumnMapping {
    return normalizeMapperOutput(raw, headers);
  }
}

/**
 * Coerce the model's tool input into a clean CsvColumnMapping:
 *  - canonical field strings must be in the actual header list (else null)
 *  - `traits` must contain only real headers, deduped against canonical assignments
 *  - any header neither mapped to a canonical field nor explicitly in
 *    traits is auto-added to traits (so nothing silently drops)
 *
 * Exported (rather than private) so it can be unit-tested without
 * spinning up Anthropic. The mapper's hot path is this function, not
 * the network call.
 */
export function normalizeMapperOutput(raw: unknown, headers: readonly string[]): CsvColumnMapping {
  const r = (raw ?? {}) as Record<string, unknown>;
  const headerSet = new Set(headers);

  const validHeader = (v: unknown): string | null =>
    typeof v === 'string' && headerSet.has(v) ? v : null;

  const canonical: Record<(typeof CSV_CANONICAL_FIELDS)[number], string | null> = {
    email: validHeader(r.email),
    external_user_id: validHeader(r.external_user_id),
    signup_at: validHeader(r.signup_at),
    timezone: validHeader(r.timezone),
    first_name: validHeader(r.first_name),
    last_name: validHeader(r.last_name),
  };

  const used = new Set(Object.values(canonical).filter((v): v is string => v !== null));
  const proposedTraits = Array.isArray(r.traits)
    ? (r.traits as unknown[]).filter(
        (h): h is string => typeof h === 'string' && headerSet.has(h) && !used.has(h),
      )
    : [];
  const traitsSet = new Set(proposedTraits);
  for (const h of headers) {
    if (!used.has(h) && !traitsSet.has(h)) traitsSet.add(h);
  }

  return {
    email: canonical.email,
    external_user_id: canonical.external_user_id,
    signup_at: canonical.signup_at,
    timezone: canonical.timezone,
    first_name: canonical.first_name,
    last_name: canonical.last_name,
    traits: [...traitsSet],
  };
}
