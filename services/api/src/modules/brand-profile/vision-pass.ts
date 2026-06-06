/**
 * Vision pass — calls claude-haiku-4-5 with an optional hero image to derive:
 *   - brandColorIndex: which paletteCandidates entry is the brand's primary colour
 *   - vibe:           design style of the landing page
 *   - imageHints:     hero image type
 *
 * If no hero image is available the call is skipped and safe defaults are returned.
 */

import Anthropic from '@anthropic-ai/sdk';
import type { AnthropicProvider } from '../ai-engine/anthropic.provider.js';
import { type CostTracker } from './cost-tracker.js';

const VISION_MODEL = 'claude-haiku-4-5' as const;
const TOOL_NAME = 'report_brand_design';

const TOOL_INPUT_SCHEMA = {
  type: 'object' as const,
  properties: {
    brandColorIndex: {
      type: 'integer' as const,
      minimum: -1,
      description:
        'Index into the paletteCandidates array identifying the primary brand colour. -1 if none match.',
    },
    vibe: {
      type: 'string' as const,
      enum: ['minimal', 'branded_card', 'editorial', 'plain'] as const,
      description: 'Overall design vibe of the landing page.',
    },
    imageHints: {
      type: 'object' as const,
      properties: {
        hero: {
          type: 'string' as const,
          enum: ['photo', 'illustration', 'abstract'] as const,
          description: 'Type of hero image, if present.',
        },
      },
    },
  },
  required: ['brandColorIndex', 'vibe', 'imageHints'] as const,
};

const SYSTEM_PROMPT =
  'You are a design analyst reviewing a SaaS landing page. ' +
  'Given the colour palette candidates and (optionally) the hero image, ' +
  'identify which palette entry is the primary brand colour and categorise ' +
  "the page's design vibe. " +
  'Respond only through the provided tool — no free text.';

export type Vibe = 'minimal' | 'branded_card' | 'editorial' | 'plain';

export type VisionResult = {
  brandColorIndex: number;
  vibe: Vibe;
  imageHints: { hero?: 'photo' | 'illustration' | 'abstract' };
};

type SupportedImageMediaType = 'image/png' | 'image/jpeg' | 'image/gif' | 'image/webp';

/**
 * Sniffs the actual image format from the base64 payload's magic bytes.
 * Hero images are fetched from arbitrary founder sites, so the real format
 * is whatever the site serves (JPEG heroes are common). Claude rejects
 * payloads whose declared media_type doesn't match the bytes, so we must
 * label from content — never assume PNG. Returns null for formats Claude
 * doesn't accept (e.g. AVIF, SVG, TIFF).
 */
export function sniffImageMediaType(base64: string): SupportedImageMediaType | null {
  // 16 prefix bytes are enough for every signature below (WebP needs 12).
  const header = Buffer.from(base64.slice(0, 24), 'base64');
  if (header.length >= 4 && header[0] === 0x89 && header[1] === 0x50 && header[2] === 0x4e) {
    return 'image/png';
  }
  if (header.length >= 3 && header[0] === 0xff && header[1] === 0xd8 && header[2] === 0xff) {
    return 'image/jpeg';
  }
  if (header.length >= 4 && header.toString('ascii', 0, 4) === 'GIF8') {
    return 'image/gif';
  }
  if (
    header.length >= 12 &&
    header.toString('ascii', 0, 4) === 'RIFF' &&
    header.toString('ascii', 8, 12) === 'WEBP'
  ) {
    return 'image/webp';
  }
  return null;
}

export interface VisionPassInput {
  paletteCandidates: string[];
  heroImageBase64?: string;
  anthropic: AnthropicProvider;
  cost: CostTracker;
}

export async function runVisionPass(input: VisionPassInput): Promise<VisionResult> {
  const { paletteCandidates, heroImageBase64, anthropic, cost } = input;

  // If there is no hero image, skip the API call and return safe defaults.
  if (!heroImageBase64) {
    cost.lastSkipReason = 'no-hero-image';
    return { brandColorIndex: 0, vibe: 'plain', imageHints: {} };
  }

  // Label the image from its actual bytes — a mismatched media_type is a hard
  // 400 from the API. Unsupported formats degrade to the no-image path rather
  // than failing the whole brand capture.
  const mediaType = sniffImageMediaType(heroImageBase64);
  if (!mediaType) {
    cost.lastSkipReason = 'unsupported-hero-image-format';
    return { brandColorIndex: 0, vibe: 'plain', imageHints: {} };
  }

  const client = anthropic.getClient();

  const userContent: Anthropic.MessageParam['content'] = [
    {
      type: 'image',
      source: {
        type: 'base64',
        media_type: mediaType,
        data: heroImageBase64,
      },
    },
    {
      type: 'text',
      text:
        `Palette candidates (0-indexed): ${JSON.stringify(paletteCandidates)}.\n` +
        'Analyse the hero image and palette to fill in the report_brand_design tool.',
    },
  ];

  const message = await client.messages.create({
    model: VISION_MODEL,
    max_tokens: 256,
    system: [
      {
        type: 'text',
        text: SYSTEM_PROMPT,
        cache_control: { type: 'ephemeral' },
      },
    ],
    tools: [
      {
        name: TOOL_NAME,
        description:
          'Report the brand design analysis: primary colour index, vibe, and image hints.',
        input_schema: TOOL_INPUT_SCHEMA,
      },
    ],
    tool_choice: { type: 'tool', name: TOOL_NAME },
    messages: [{ role: 'user', content: userContent }],
  });

  // Accumulate cost
  const usage = message.usage as Anthropic.Usage & {
    cache_creation_input_tokens?: number;
    cache_read_input_tokens?: number;
  };
  cost.add(
    {
      input: usage.input_tokens,
      output: usage.output_tokens,
      cacheWrite: usage.cache_creation_input_tokens ?? 0,
      cacheRead: usage.cache_read_input_tokens ?? 0,
    },
    'haiku-4-5',
  );

  // Extract tool-use block
  const toolBlock = message.content.find((b): b is Anthropic.ToolUseBlock => b.type === 'tool_use');
  if (!toolBlock) {
    // Fallback gracefully
    return { brandColorIndex: 0, vibe: 'plain', imageHints: {} };
  }

  const raw = toolBlock.input as {
    brandColorIndex?: number;
    vibe?: string;
    imageHints?: { hero?: string };
  };

  const brandColorIndex = typeof raw.brandColorIndex === 'number' ? raw.brandColorIndex : 0;
  const vibe: Vibe =
    raw.vibe === 'minimal' ||
    raw.vibe === 'branded_card' ||
    raw.vibe === 'editorial' ||
    raw.vibe === 'plain'
      ? raw.vibe
      : 'plain';
  const hero =
    raw.imageHints?.hero === 'photo' ||
    raw.imageHints?.hero === 'illustration' ||
    raw.imageHints?.hero === 'abstract'
      ? raw.imageHints.hero
      : undefined;

  return { brandColorIndex, vibe, imageHints: hero ? { hero } : {} };
}
