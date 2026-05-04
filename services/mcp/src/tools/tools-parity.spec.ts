/**
 * tools-parity.spec.ts
 *
 * Asserts that the 4 MCP transport-layer tool definitions in services/mcp/src/tools/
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
 */

import { z } from 'zod';
import { afListUsersTool } from './af-list-users.tool.js';
import { afGetUserProfileTool } from './af-get-user-profile.tool.js';
import { afGetMetricsTool } from './af-get-metrics.tool.js';
import { afSearchKbTool } from './af-search-kb.tool.js';

/** Minimal typed view of a Zod schema's internal _def. */
interface ZodDef {
  typeName: string;
  innerType?: z.ZodTypeAny;
  shape?: z.ZodRawShape | (() => z.ZodRawShape);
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
 * Canonical schemas — must match services/api/src/modules/chat/tools/*.tool.ts.
 * Update both when the API changes.
 */
const canonicalSchemas = {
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
};

const mcpTools = {
  af_list_users: afListUsersTool,
  af_get_user_profile: afGetUserProfileTool,
  af_get_metrics: afGetMetricsTool,
  af_search_kb: afSearchKbTool,
};

describe('tools-parity: MCP tool schemas match canonical API schemas', () => {
  for (const [name, canonicalSchema] of Object.entries(canonicalSchemas)) {
    const toolName = name as keyof typeof mcpTools;
    const mcpTool = mcpTools[toolName];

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

      it('is not destructive', () => {
        expect(mcpTool.destructive).toBe(false);
      });

      it('does not require confirmation', () => {
        expect(mcpTool.confirmationRequired).toBe(false);
      });
    });
  }
});
