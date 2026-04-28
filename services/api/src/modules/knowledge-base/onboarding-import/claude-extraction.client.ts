import { Injectable, InternalServerErrorException, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Anthropic from '@anthropic-ai/sdk';
import { OnboardingImportExtraction } from '@ai-revenue-manager/shared';
import type { Env } from '@ai-revenue-manager/shared';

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

export interface ExtractionInput {
  homepageText: string;
  pricingText?: string;
}

@Injectable()
export class ClaudeExtractionClient {
  private readonly logger = new Logger(ClaudeExtractionClient.name);
  private readonly anthropic: Anthropic;
  private readonly model: string;

  constructor(private readonly config: ConfigService<Env, true>) {
    const apiKey = this.config.get('ANTHROPIC_API_KEY', { infer: true });
    this.model = this.config.get('ANTHROPIC_EXTRACTION_MODEL', { infer: true });
    this.anthropic = new Anthropic({ apiKey });
  }

  /**
   * Calls Claude with a tool-use prompt to extract structured product information.
   * Validates the response against the OnboardingImportExtraction Zod schema.
   * Throws EXTRACTION_FAILED if the API call fails or the output fails validation.
   *
   * Note: API key is never logged.
   */
  async extract(input: ExtractionInput): Promise<OnboardingImportExtraction> {
    const prompt = buildPrompt(input);

    let message: Anthropic.Message;
    try {
      message = await this.anthropic.messages.create({
        model: this.model,
        max_tokens: 4096,
        tools: [
          {
            name: EXTRACTION_TOOL_NAME,
            description: EXTRACTION_TOOL_DESCRIPTION,
            input_schema: EXTRACTION_TOOL_INPUT_SCHEMA,
          },
        ],
        tool_choice: { type: 'tool', name: EXTRACTION_TOOL_NAME },
        messages: [{ role: 'user', content: prompt }],
      });
    } catch (err: unknown) {
      this.logger.error({ error: String(err) }, 'Claude extraction API call failed');
      throw new InternalServerErrorException({
        code: 'EXTRACTION_FAILED',
        message: 'Failed to call Claude extraction API',
      });
    }

    // Find the tool_use block in the response
    const toolUseBlock = message.content.find(
      (block): block is Anthropic.ToolUseBlock => block.type === 'tool_use',
    );

    if (!toolUseBlock) {
      this.logger.error(
        { stopReason: message.stop_reason },
        'Claude did not return a tool_use block',
      );
      throw new InternalServerErrorException({
        code: 'EXTRACTION_FAILED',
        message: 'Claude did not return structured extraction output',
      });
    }

    // Validate against Zod schema — rejects any output that fails
    const parsed = OnboardingImportExtraction.safeParse(toolUseBlock.input);
    if (!parsed.success) {
      this.logger.error(
        { zodErrors: parsed.error.issues },
        'Claude extraction output failed Zod schema validation',
      );
      throw new InternalServerErrorException({
        code: 'EXTRACTION_FAILED',
        message: 'Claude extraction output did not match expected schema',
      });
    }

    return parsed.data;
  }
}

function buildPrompt(input: ExtractionInput): string {
  const sections: string[] = ['<homepage>', input.homepageText, '</homepage>'];

  if (input.pricingText) {
    sections.push('<pricing_page>', input.pricingText, '</pricing_page>');
  }

  return (
    'You are extracting product information from a SaaS company website. ' +
    'Use the provided tool to return structured product data. ' +
    'Base your answers only on what is explicitly stated in the page text.\n\n' +
    sections.join('\n')
  );
}
