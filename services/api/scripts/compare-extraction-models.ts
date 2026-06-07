/**
 * One-off quality gate for the Haiku extraction default (fast-onboarding-dag).
 * Fetches real homepage HTML, converts via the markitdown sidecar, runs the
 * SAME extraction prompt + tool schema (copied from claude-extraction.client,
 * where they are module-private) against Sonnet and Haiku, and prints a
 * field-completeness comparison. Not wired into CI — run manually:
 *
 *   cd services/api && pnpm exec tsx scripts/compare-extraction-models.ts https://example.com [...urls]
 */
/* eslint-disable no-console */
import 'dotenv/config';
import Anthropic from '@anthropic-ai/sdk';
import { OnboardingImportExtraction } from '@ai-revenue-manager/shared';

const MODELS = ['claude-sonnet-4-5-20250929', 'claude-haiku-4-5-20251001'];

// Copied verbatim from claude-extraction.client.ts (module-private there).
const EXTRACTION_TOOL_NAME = 'extract_product_info';
const EXTRACTION_TOOL_DESCRIPTION =
  'Extract structured product information from the provided web page text. ' +
  'Return all fields as accurately as possible based on what is visible on the page.';
const EXTRACTION_TOOL_INPUT_SCHEMA = {
  type: 'object' as const,
  properties: {
    product_name: {
      type: 'string',
      description: 'The product or company name as it appears on the page.',
    },
    value_prop: {
      type: 'string',
      description: 'The primary value proposition or tagline of the product.',
    },
    tariffs: {
      type: 'array',
      description: 'Pricing tiers or plans listed on the page.',
      items: {
        type: 'object',
        properties: {
          name: { type: 'string', description: 'Plan name (e.g. "Starter", "Pro", "Enterprise").' },
          price: {
            type: 'string',
            description: 'Price string (e.g. "$29/month"). Omit if unknown.',
          },
          summary: { type: 'string', description: 'Short summary of what this plan includes.' },
        },
        required: ['name', 'summary'],
      },
    },
    features: {
      type: 'array',
      description: 'Key product features or capabilities.',
      items: {
        type: 'object',
        properties: {
          name: { type: 'string', description: 'Feature name.' },
          summary: { type: 'string', description: 'One-sentence description of the feature.' },
        },
        required: ['name', 'summary'],
      },
    },
  },
  required: ['product_name', 'value_prop', 'tariffs', 'features'],
};

async function fetchMarkdown(url: string): Promise<string> {
  const htmlRes = await fetch(url, { redirect: 'follow' });
  if (!htmlRes.ok) throw new Error(`HTTP ${htmlRes.status} for ${url}`);
  const html = await htmlRes.text();

  const sidecar = process.env.MARKITDOWN_URL ?? 'http://localhost:51080';
  const form = new FormData();
  form.append('file', new Blob([html], { type: 'text/html' }), 'page.html');
  form.append('mime_type', 'text/html');
  const res = await fetch(`${sidecar}/extract`, { method: 'POST', body: form });
  if (!res.ok) throw new Error(`markitdown ${res.status} for ${url}: ${await res.text()}`);
  const body = (await res.json()) as { markdown: string };
  return body.markdown;
}

async function extractWith(model: string, homepageText: string) {
  const anthropic = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });
  const t0 = Date.now();
  const message = await anthropic.messages.create({
    model,
    max_tokens: 4096,
    tools: [
      {
        name: EXTRACTION_TOOL_NAME,
        description: EXTRACTION_TOOL_DESCRIPTION,
        input_schema: EXTRACTION_TOOL_INPUT_SCHEMA,
      },
    ],
    tool_choice: { type: 'tool', name: EXTRACTION_TOOL_NAME },
    messages: [{ role: 'user', content: `<homepage>\n${homepageText}\n</homepage>` }],
  });
  const ms = Date.now() - t0;
  const block = message.content.find((b) => b.type === 'tool_use');
  const parsed = OnboardingImportExtraction.safeParse(block && 'input' in block ? block.input : {});
  return { ms, ok: parsed.success, data: parsed.success ? parsed.data : null };
}

async function main(): Promise<void> {
  const urls = process.argv.slice(2);
  if (urls.length === 0) {
    console.error('usage: tsx scripts/compare-extraction-models.ts <url> [...urls]');
    process.exit(1);
  }

  for (const url of urls) {
    console.log(`\n━━━ ${url} ━━━`);
    const text = await fetchMarkdown(url);
    console.log(`  homepage text: ${text.length} chars`);
    for (const model of MODELS) {
      const r = await extractWith(model, text);
      if (!r.ok || !r.data) {
        console.log(`  ${model}: SCHEMA FAIL (${r.ms} ms)`);
        continue;
      }
      const d = r.data;
      console.log(
        `  ${model}: ${r.ms} ms · name="${d.product_name}" · value_prop ${d.value_prop.length} chars · ${d.tariffs.length} tariffs · ${d.features.length} features`,
      );
      for (const f of d.features.slice(0, 4))
        console.log(`      - ${f.name}: ${f.summary.slice(0, 70)}`);
    }
  }
}

void main();
