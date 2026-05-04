/**
 * tools-parity.spec.ts
 *
 * Asserts that the 15 MCP transport-layer tool definitions in services/mcp/src/tools/
 * have schemas that match the canonical definitions.
 *
 * We compare schema shapes by inspecting the Zod _def structure. Both sides
 * must define the same keys with the same types — parity drift is caught here
 * before it silently breaks Claude Desktop sessions.
 *
 * Strategy: Instead of importing the API tool files directly (which would pull
 * in NestJS/Prisma/Luxon dependencies), we extract just the input schemas from
 * the MCP tools and compare them against expected shapes declared inline.
 * The canonical schemas are duplicated here to catch drift on both sides.
 *
 * Note: af_pause_user and af_resume_user use ZodDiscriminatedUnion — those
 * tools are verified structurally (discriminator key, option count, option keys)
 * rather than the flat-object field-type comparison used for plain ZodObject tools.
 */

import { z } from 'zod';
import { afListUsersTool } from './af-list-users.tool.js';
import { afGetUserProfileTool } from './af-get-user-profile.tool.js';
import { afGetMetricsTool } from './af-get-metrics.tool.js';
import { afSearchKbTool } from './af-search-kb.tool.js';
import { afPauseUserTool } from './af-pause-user.tool.js';
import { afResumeUserTool } from './af-resume-user.tool.js';
import { afEditDraftTool } from './af-edit-draft.tool.js';
import { afApproveDraftTool } from './af-approve-draft.tool.js';
import { afSkipDraftTool } from './af-skip-draft.tool.js';
import { afPostponeDraftTool } from './af-postpone-draft.tool.js';
import { afChangeSettingsTool } from './af-change-settings.tool.js';
import { afSendTestEmailTool } from './af-send-test-email.tool.js';
import { afRevokeApiKeyTool } from './af-revoke-api-key.tool.js';
import { afPauseProjectTool } from './af-pause-project.tool.js';
import { afResumeProjectTool } from './af-resume-project.tool.js';

/** Minimal typed view of a Zod schema's internal _def. */
interface ZodDef {
  typeName: string;
  innerType?: z.ZodTypeAny;
  shape?: z.ZodRawShape | (() => z.ZodRawShape);
  // For ZodDiscriminatedUnion
  discriminator?: string;
  options?: z.ZodTypeAny[];
}

function getZodDef(schema: z.ZodTypeAny): ZodDef {
  return schema._def as ZodDef;
}

function unwrapDefault(schema: z.ZodTypeAny): z.ZodTypeAny {
  const def = getZodDef(schema);
  if (def.typeName === 'ZodDefault' && def.innerType) {
    return def.innerType;
  }
  return schema;
}

function getShape(schema: z.ZodTypeAny): z.ZodRawShape {
  const s = unwrapDefault(schema);
  const obj = s as z.ZodObject<z.ZodRawShape>;
  // obj.shape may be a plain object or a function (Zod v3 lazy shapes).
  // We cast to unknown first to avoid conflicting ESLint/TS rules.
  const rawShape = obj.shape as unknown;
  if (typeof rawShape === 'function') {
    return (rawShape as () => z.ZodRawShape)();
  }
  return rawShape as z.ZodRawShape;
}

/**
 * Extract the shape keys from a Zod object schema for comparison.
 */
function shapeKeys(schema: z.ZodTypeAny): string[] {
  return Object.keys(getShape(schema)).sort();
}

/**
 * Returns a map of field → Zod type name for comparison.
 * Unwraps ZodOptional/ZodDefault to the inner type name.
 */
function schemaFieldTypes(schema: z.ZodTypeAny): Record<string, string> {
  const shape = getShape(schema);
  const result: Record<string, string> = {};
  for (const [key, field] of Object.entries(shape)) {
    let f: z.ZodTypeAny = field;
    let def = getZodDef(f);
    if (def.typeName === 'ZodOptional' && def.innerType) {
      f = def.innerType;
      def = getZodDef(f);
    }
    if (def.typeName === 'ZodDefault' && def.innerType) {
      f = def.innerType;
      def = getZodDef(f);
    }
    result[key] = def.typeName;
  }
  return result;
}

/**
 * Get the discriminator key and option count from a ZodDiscriminatedUnion.
 */
function getDiscriminatedUnionInfo(schema: z.ZodTypeAny): {
  discriminator: string;
  optionCount: number;
  optionKeys: string[][];
} {
  const def = getZodDef(schema);
  if (def.typeName !== 'ZodDiscriminatedUnion') {
    throw new Error(`Expected ZodDiscriminatedUnion, got ${def.typeName}`);
  }
  const rawOptions: unknown[] = def.options ?? [];
  const options = rawOptions as z.ZodTypeAny[];
  return {
    discriminator: def.discriminator ?? '',
    optionCount: options.length,
    optionKeys: options.map((opt) => Object.keys(getShape(opt)).sort()),
  };
}

/**
 * Canonical schemas — must match services/api/src/modules/chat/tools/*.tool.ts.
 * Update both when the API changes.
 */
const canonicalSchemas = {
  // ── Read tools ──────────────────────────────────────────────────────────────
  af_list_users: z.object({
    search: z.string().optional(),
    lifecycleStage: z
      .enum([
        'signed_up',
        'onboarding',
        'activated',
        'paying',
        'at_risk',
        'churned',
        'trial',
        'past_due',
        'cancelled',
      ])
      .optional(),
    limit: z.coerce.number().int().min(1).max(100).default(20),
  }),
  af_get_user_profile: z.object({
    userId: z.string().uuid().optional(),
    externalId: z.string().min(1).optional(),
  }),
  af_get_metrics: z.object({
    from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  }),
  af_search_kb: z.object({
    query: z.string().min(1),
    topK: z.coerce.number().int().min(1).max(20).default(5),
  }),

  // ── Write tools (flat ZodObject) ─────────────────────────────────────────────
  af_edit_draft: z.object({
    draftId: z.string().uuid(),
    subject: z.string().optional(),
    bodyHtml: z.string().optional(),
    bodyText: z.string().optional(),
    ctaText: z.string().optional(),
    ctaUrl: z.string().optional(),
  }),
  af_approve_draft: z.object({
    draftId: z.string().uuid(),
  }),
  af_skip_draft: z.object({
    draftId: z.string().uuid(),
  }),
  af_postpone_draft: z.object({
    draftId: z.string().uuid(),
    hours: z.number().int().min(1).max(72),
  }),
  af_change_settings: z.object({
    autoSendEnabled: z.boolean().optional(),
    deadlineHours: z
      .union([z.literal(1), z.literal(2), z.literal(3), z.literal(4), z.literal(8), z.literal(24)])
      .optional(),
    quietHoursStart: z.number().int().min(0).max(23).optional(),
    quietHoursEnd: z.number().int().min(0).max(23).optional(),
    frequencyPreset: z.enum(['conservative', 'balanced', 'aggressive']).optional(),
    replyTo: z.string().email().nullable().optional(),
  }),
  af_send_test_email: z.object({
    to: z.string().email().optional(),
  }),
  af_revoke_api_key: z.object({
    apiKeyId: z.string().uuid(),
  }),
  af_pause_project: z.object({
    reason: z.string().max(255).optional(),
  }),
  af_resume_project: z.object({}),
};

/** Discriminated-union tools are checked separately (not flat-object comparison). */
const canonicalDiscriminatedUnions = {
  af_pause_user: {
    discriminator: 'mode',
    optionCount: 2,
    // Each option's keys sorted
    optionKeys: [
      ['mode', 'userId'],
      ['cohort', 'mode'],
    ],
  },
  af_resume_user: {
    discriminator: 'mode',
    optionCount: 2,
    optionKeys: [
      ['mode', 'userId'],
      ['cohort', 'mode'],
    ],
  },
};

const mcpFlatTools = {
  af_list_users: afListUsersTool,
  af_get_user_profile: afGetUserProfileTool,
  af_get_metrics: afGetMetricsTool,
  af_search_kb: afSearchKbTool,
  af_edit_draft: afEditDraftTool,
  af_approve_draft: afApproveDraftTool,
  af_skip_draft: afSkipDraftTool,
  af_postpone_draft: afPostponeDraftTool,
  af_change_settings: afChangeSettingsTool,
  af_send_test_email: afSendTestEmailTool,
  af_revoke_api_key: afRevokeApiKeyTool,
  af_pause_project: afPauseProjectTool,
  af_resume_project: afResumeProjectTool,
};

const mcpDiscriminatedUnionTools = {
  af_pause_user: afPauseUserTool,
  af_resume_user: afResumeUserTool,
};

describe('tools-parity: MCP tool schemas match canonical API schemas', () => {
  // ── Flat-object tools ───────────────────────────────────────────────────────
  for (const [name, canonicalSchema] of Object.entries(canonicalSchemas)) {
    const toolName = name as keyof typeof mcpFlatTools;
    const mcpTool = mcpFlatTools[toolName];

    describe(name, () => {
      it('tool name is correct', () => {
        expect(mcpTool.name).toBe(name);
      });

      it('inputSchema has the same field keys as the canonical schema', () => {
        const mcpKeys = shapeKeys(mcpTool.inputSchema);
        const canonicalKeys = shapeKeys(canonicalSchema);
        expect(mcpKeys).toEqual(canonicalKeys);
      });

      it('inputSchema has the same field types as the canonical schema', () => {
        const mcpTypes = schemaFieldTypes(mcpTool.inputSchema);
        const canonicalTypes = schemaFieldTypes(canonicalSchema);
        expect(mcpTypes).toEqual(canonicalTypes);
      });

      it('is destructive (write tool) or non-destructive (read tool)', () => {
        // Read tools: af_list_users, af_get_user_profile, af_get_metrics, af_search_kb
        const readTools = new Set([
          'af_list_users',
          'af_get_user_profile',
          'af_get_metrics',
          'af_search_kb',
        ]);
        if (readTools.has(name)) {
          expect(mcpTool.destructive).toBe(false);
          expect(mcpTool.confirmationRequired).toBe(false);
        } else {
          expect(mcpTool.destructive).toBe(true);
          expect(mcpTool.confirmationRequired).toBe(true);
        }
      });
    });
  }

  // ── Discriminated-union write tools ─────────────────────────────────────────
  for (const [name, canonical] of Object.entries(canonicalDiscriminatedUnions)) {
    const toolName = name as keyof typeof mcpDiscriminatedUnionTools;
    const mcpTool = mcpDiscriminatedUnionTools[toolName];

    describe(name, () => {
      it('tool name is correct', () => {
        expect(mcpTool.name).toBe(name);
      });

      it('inputSchema is a ZodDiscriminatedUnion with correct discriminator', () => {
        const info = getDiscriminatedUnionInfo(mcpTool.inputSchema);
        expect(info.discriminator).toBe(canonical.discriminator);
      });

      it('discriminated union has correct number of options', () => {
        const info = getDiscriminatedUnionInfo(mcpTool.inputSchema);
        expect(info.optionCount).toBe(canonical.optionCount);
      });

      it('discriminated union option keys match canonical', () => {
        const info = getDiscriminatedUnionInfo(mcpTool.inputSchema);
        // Sort both sides' option-key-arrays before comparing (order may vary)
        const sortedActual = info.optionKeys
          .map((keys) => keys.sort())
          .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
        const sortedExpected = canonical.optionKeys
          .map((keys) => [...keys].sort())
          .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
        expect(sortedActual).toEqual(sortedExpected);
      });

      it('is destructive and requires confirmation', () => {
        expect(mcpTool.destructive).toBe(true);
        expect(mcpTool.confirmationRequired).toBe(true);
      });
    });
  }
});
