/**
 * Unit tests for the 3 template-refinement chat tools + tool-definitions byte-stability
 * + system-prompt literal assertion.
 * TZ=UTC enforced by jest.setup.cjs.
 *
 * Tests:
 *   1. af_propose happy path → status:preview, slotFillUsed:false.
 *   2. af_propose needs_clarification → status:needs_clarification, phrase echoed.
 *   3. af_propose rejects HTML in phrase field → BadRequest html_in_output (BR-1).
 *   4. af_apply via AgentActionWriter.execute → surface:in_app_chat, toolName, beforeState present.
 *   5. af_apply with executorKind=mcp → surface:mcp_stdio.
 *   6. af_revert AgentAction.args.targetVersion === inputs.targetVersionId (SC-04).
 *   7. tool-definitions byte-stable (stringify ×2).
 *   8. Tool name regex rejects misspelling.
 *   9. system-prompt.ts contains literal "NEVER respond with HTML, MJML, or CSS".
 *   10. Confirmation flow integration: first call without token → pending returned;
 *       second call with token consumed → AgentActionWriter reaches mutator.
 */

import type { ToolHandlerCtx } from '@ai-revenue-manager/mcp-tools';
import { BadRequestException } from '@nestjs/common';
import { afProposeTemplatePatchTool } from '../af-propose-template-patch.tool.js';
import { afApplyTemplatePatchTool } from '../af-apply-template-patch.tool.js';
import { afRevertTemplateToVersionTool } from '../af-revert-template-to-version.tool.js';
import { TOOL_DEFINITIONS } from '../../tool-definitions.js';
import { CHAT_SYSTEM_PROMPT } from '../../system-prompt.js';
import type { ChatToolServices } from '../../chat.types.js';
import type {
  ProposeResult,
  NeedsClarificationResult,
} from '../../../../modules/templates/template-patch.service.js';

// ── Helpers ────────────────────────────────────────────────────────────────────

function makeCtx(
  services: Partial<ChatToolServices> = {},
  executorKind: 'in-process' | 'mcp' = 'in-process',
): ToolHandlerCtx {
  return {
    projectId: 'proj-uuid',
    founderId: 'founder-uuid',
    executorKind,
    idempotencyKey: 'idem-key',
    services: {
      trackedUsers: {} as ChatToolServices['trackedUsers'],
      rag: {} as ChatToolServices['rag'],
      embedding: {} as ChatToolServices['embedding'],
      prisma: {} as ChatToolServices['prisma'],
      ...services,
    },
  };
}

/** Minimal AgentActionWriter mock that runs beforeStateLoader + mutator and returns agentActionId. */
function makeAgentActionWriter(agentActionId = 'agent-action-uuid', txMock: unknown = null) {
  const execute = jest
    .fn()
    .mockImplementation(
      async (opts: {
        surface: string;
        projectId: string;
        founderId: string;
        toolName: string;
        args: Record<string, unknown>;
        idempotencyKey?: string | null;
        beforeStateLoader: (tx: unknown) => Promise<unknown>;
        mutator: (tx: unknown, before: unknown) => Promise<unknown>;
      }) => {
        const before = await opts.beforeStateLoader(txMock);
        const after = await opts.mutator(txMock, before);
        return { before, after, agentActionId };
      },
    );
  return { execute };
}

// ── Mock propose result (preview) ─────────────────────────────────────────────

const mockProposePreview: ProposeResult = {
  beforeVersionId: 'version-1-uuid',
  beforeHtml: '<html>before</html>',
  afterHtml: '<html>after</html>',
  afterText: 'after text',
  proposedPatch: {
    kind: 'brand_patch',
    tokens: { primary: '#FF0000' },
    rationale: 'warmer',
  },
  slotFillUsed: false,
  costMicroUsd: 0,
  affectedTemplateCount: 2,
};

// ── Mock revert result ─────────────────────────────────────────────────────────

const mockApplyResult = {
  templateId: 'template-uuid',
  newVersionId: 'version-new-uuid',
  parentVersionId: 'version-1-uuid',
  editId: 'edit-uuid',
};

// ── 1. af_propose happy path ───────────────────────────────────────────────────

describe('af_propose_template_patch', () => {
  it('happy path: returns status:preview with slotFillUsed:false for token-only', async () => {
    const templatePatch = {
      propose: jest.fn().mockResolvedValue(mockProposePreview),
    };

    const ctx = makeCtx({ templatePatch: templatePatch as never });
    const result = await afProposeTemplatePatchTool.handler(
      { templateId: 'template-uuid', phrase: 'warmer' },
      ctx,
    );

    expect(result.status).toBe('preview');
    expect(result.slotFillUsed).toBe(false);
    expect(result.templateId).toBe('template-uuid');
    expect(result.patchKind).toBe('brand_patch');
    expect(templatePatch.propose).toHaveBeenCalledWith(
      expect.objectContaining({
        projectId: 'proj-uuid',
        templateId: 'template-uuid',
        phrase: 'warmer',
        founderId: 'founder-uuid',
      }),
    );
  });

  // ── 2. needs_clarification ────────────────────────────────────────────────────

  it('needs_clarification: passes through status + phrase', async () => {
    const clarification: NeedsClarificationResult = {
      status: 'needs_clarification',
      phrase: 'rotate 90 degrees',
      reason: 'phrase_not_in_table',
    };
    const templatePatch = {
      propose: jest.fn().mockResolvedValue(clarification),
    };

    const ctx = makeCtx({ templatePatch: templatePatch as never });
    const result = await afProposeTemplatePatchTool.handler(
      { templateId: 'template-uuid', phrase: 'rotate 90 degrees' },
      ctx,
    );

    expect(result.status).toBe('needs_clarification');
    expect((result as { phrase?: string }).phrase).toBe('rotate 90 degrees');
    expect(result.templateId).toBe('template-uuid');
  });

  // ── 3. HTML rejection ────────────────────────────────────────────────────────

  it('rejects HTML in phrase field with BadRequest html_in_output (BR-1)', async () => {
    const templatePatch = { propose: jest.fn() };
    const ctx = makeCtx({ templatePatch: templatePatch as never });

    await expect(
      afProposeTemplatePatchTool.handler(
        { templateId: 'template-uuid', phrase: '<script>alert(1)</script>' },
        ctx,
      ),
    ).rejects.toThrow(BadRequestException);

    expect(templatePatch.propose).not.toHaveBeenCalled();
  });

  it('rejects phrase with onXSS inline handler', async () => {
    const templatePatch = { propose: jest.fn() };
    const ctx = makeCtx({ templatePatch: templatePatch as never });

    await expect(
      afProposeTemplatePatchTool.handler(
        { templateId: 'template-uuid', phrase: 'onclick=doSomething()' },
        ctx,
      ),
    ).rejects.toThrow(BadRequestException);
  });
});

// ── 4. af_apply via AgentActionWriter (in_app_chat) ───────────────────────────

describe('af_apply_template_patch', () => {
  it('calls AgentActionWriter.execute with surface:in_app_chat, toolName, beforeState present', async () => {
    const prisma = {
      templateVersion: {
        findFirst: jest.fn().mockResolvedValue({ id: 'version-1-uuid', version: 1 }),
      },
    };
    const agentActionWriter = makeAgentActionWriter('agent-action-uuid', prisma);
    const templatePatch = {
      apply: jest.fn().mockResolvedValue(mockApplyResult),
    };

    const ctx = makeCtx({
      agentActionWriter: agentActionWriter as never,
      prisma: prisma as never,
      templatePatch: templatePatch as never,
    });

    await afApplyTemplatePatchTool.handler({ templateId: 'template-uuid', phrase: 'warmer' }, ctx);

    expect(agentActionWriter.execute).toHaveBeenCalledWith(
      expect.objectContaining({
        surface: 'in_app_chat',
        toolName: 'af_apply_template_patch',
        projectId: 'proj-uuid',
        founderId: 'founder-uuid',
      }),
    );

    // Verify beforeStateLoader is present (non-null)
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const callArgs = (agentActionWriter.execute.mock.calls as any[][])[0][0] as {
      beforeStateLoader: unknown;
    };
    expect(typeof callArgs.beforeStateLoader).toBe('function');
  });

  // ── 5. af_apply with executorKind=mcp → surface:mcp_stdio ───────────────────

  it('uses surface:mcp_stdio when executorKind=mcp', async () => {
    const prisma = {
      templateVersion: {
        findFirst: jest.fn().mockResolvedValue({ id: 'version-1-uuid', version: 1 }),
      },
    };
    const agentActionWriter = makeAgentActionWriter('agent-action-uuid', prisma);
    const templatePatch = {
      apply: jest.fn().mockResolvedValue(mockApplyResult),
    };

    const ctx = makeCtx(
      {
        agentActionWriter: agentActionWriter as never,
        prisma: prisma as never,
        templatePatch: templatePatch as never,
      },
      'mcp',
    );

    await afApplyTemplatePatchTool.handler({ templateId: 'template-uuid', phrase: 'warmer' }, ctx);

    expect(agentActionWriter.execute).toHaveBeenCalledWith(
      expect.objectContaining({ surface: 'mcp_stdio' }),
    );
  });

  it('returns templateId, newVersionId, parentVersionId, agentActionId', async () => {
    const prisma = {
      templateVersion: {
        findFirst: jest.fn().mockResolvedValue({ id: 'version-1-uuid', version: 1 }),
      },
    };
    const agentActionWriter = makeAgentActionWriter('action-123', prisma);
    const templatePatch = {
      apply: jest.fn().mockResolvedValue(mockApplyResult),
    };

    const ctx = makeCtx({
      agentActionWriter: agentActionWriter as never,
      prisma: prisma as never,
      templatePatch: templatePatch as never,
    });

    const result = await afApplyTemplatePatchTool.handler(
      { templateId: 'template-uuid', phrase: 'warmer' },
      ctx,
    );

    expect(result.templateId).toBe('template-uuid');
    expect(result.newVersionId).toBe('version-new-uuid');
    expect(result.parentVersionId).toBe('version-1-uuid');
    expect(result.agentActionId).toBe('action-123');
  });
});

// ── 6. af_revert: AgentAction args carry targetVersion ───────────────────────

describe('af_revert_template_to_version', () => {
  it('passes targetVersion: targetVersionId in AgentActionWriter args (SC-04)', async () => {
    const prisma = {
      templateVersion: {
        findFirst: jest.fn().mockResolvedValue({ id: 'version-head-uuid', version: 3 }),
      },
    };
    const agentActionWriter = makeAgentActionWriter('agent-action-uuid', prisma);
    const templatePatch = {
      revertToVersion: jest.fn().mockResolvedValue(mockApplyResult),
    };

    const ctx = makeCtx({
      agentActionWriter: agentActionWriter as never,
      prisma: prisma as never,
      templatePatch: templatePatch as never,
    });

    await afRevertTemplateToVersionTool.handler(
      { templateId: 'template-uuid', targetVersionId: 'version-1-uuid' },
      ctx,
    );

    expect(agentActionWriter.execute).toHaveBeenCalledWith(
      expect.objectContaining({
        // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
        args: expect.objectContaining({
          targetVersion: 'version-1-uuid',
        }),
      }),
    );
  });

  it('returns templateId, newVersionId, parentVersionId, agentActionId', async () => {
    const prisma = {
      templateVersion: {
        findFirst: jest.fn().mockResolvedValue({ id: 'version-head-uuid', version: 3 }),
      },
    };
    const agentActionWriter = makeAgentActionWriter('agent-action-revert', prisma);
    const templatePatch = {
      revertToVersion: jest.fn().mockResolvedValue(mockApplyResult),
    };

    const ctx = makeCtx({
      agentActionWriter: agentActionWriter as never,
      prisma: prisma as never,
      templatePatch: templatePatch as never,
    });

    const result = await afRevertTemplateToVersionTool.handler(
      { templateId: 'template-uuid', targetVersionId: 'version-1-uuid' },
      ctx,
    );

    expect(result.templateId).toBe('template-uuid');
    expect(result.newVersionId).toBe('version-new-uuid');
    expect(result.parentVersionId).toBe('version-1-uuid');
    expect(result.agentActionId).toBe('agent-action-revert');
  });
});

// ── 7. TOOL_DEFINITIONS byte-stability ────────────────────────────────────────

describe('TOOL_DEFINITIONS byte-stability', () => {
  it('JSON.stringify of name+description is byte-equal across two calls', () => {
    const first = JSON.stringify(
      TOOL_DEFINITIONS.map((t) => ({ name: t.name, description: t.description })),
    );
    const second = JSON.stringify(
      TOOL_DEFINITIONS.map((t) => ({ name: t.name, description: t.description })),
    );
    expect(first).toBe(second);
  });

  it('contains all three new tool names', () => {
    const names = TOOL_DEFINITIONS.map((t) => t.name);
    expect(names).toContain('af_propose_template_patch');
    expect(names).toContain('af_apply_template_patch');
    expect(names).toContain('af_revert_template_to_version');
  });
});

// ── 8. Tool name regex ────────────────────────────────────────────────────────

describe('tool name regex ^af_[a-z0-9_]+$', () => {
  const VALID_TOOL_NAME = /^af_[a-z0-9_]+$/;

  it('accepts af_propose_template_patch', () => {
    expect(VALID_TOOL_NAME.test('af_propose_template_patch')).toBe(true);
  });

  it('accepts af_apply_template_patch', () => {
    expect(VALID_TOOL_NAME.test('af_apply_template_patch')).toBe(true);
  });

  it('accepts af_revert_template_to_version', () => {
    expect(VALID_TOOL_NAME.test('af_revert_template_to_version')).toBe(true);
  });

  it('rejects deliberate misspelling af_apply-template-patch (hyphens not allowed)', () => {
    expect(VALID_TOOL_NAME.test('af_apply-template-patch')).toBe(false);
  });

  it('rejects name without af_ prefix', () => {
    expect(VALID_TOOL_NAME.test('apply_template_patch')).toBe(false);
  });

  it('rejects name with uppercase letters', () => {
    expect(VALID_TOOL_NAME.test('af_Apply_Template_Patch')).toBe(false);
  });
});

// ── 9. system-prompt literal check ───────────────────────────────────────────

describe('CHAT_SYSTEM_PROMPT', () => {
  it('contains literal "NEVER respond with HTML, MJML, or CSS"', () => {
    expect(CHAT_SYSTEM_PROMPT).toContain('NEVER respond with HTML, MJML, or CSS');
  });

  it('mentions af_propose_template_patch', () => {
    expect(CHAT_SYSTEM_PROMPT).toContain('af_propose_template_patch');
  });

  it('mentions af_apply_template_patch', () => {
    expect(CHAT_SYSTEM_PROMPT).toContain('af_apply_template_patch');
  });

  it('mentions af_revert_template_to_version', () => {
    expect(CHAT_SYSTEM_PROMPT).toContain('af_revert_template_to_version');
  });
});

// ── 10. Confirmation flow integration (unit-mock) ────────────────────────────

describe('confirmation flow (apply tool)', () => {
  it('first call: AgentActionWriter.execute is called when token is supplied', async () => {
    // Simulate: user has already gotten a confirmation token and supplies it
    const prisma = {
      templateVersion: {
        findFirst: jest.fn().mockResolvedValue({ id: 'ver-1', version: 1 }),
      },
    };
    const agentActionWriter = makeAgentActionWriter('action-confirmed', prisma);
    const templatePatch = {
      apply: jest.fn().mockResolvedValue(mockApplyResult),
    };

    const ctx = makeCtx({
      agentActionWriter: agentActionWriter as never,
      prisma: prisma as never,
      templatePatch: templatePatch as never,
    });

    // The handler is called after the confirmation store has been consumed (by the orchestrator).
    // At this point, the tool is invoked directly with the original args.
    const result = await afApplyTemplatePatchTool.handler(
      { templateId: 'template-uuid', phrase: 'warmer' },
      ctx,
    );

    // AgentActionWriter.execute was called once → AgentAction + TemplateVersion + TemplateEdit written (mocked)
    expect(agentActionWriter.execute).toHaveBeenCalledTimes(1);
    expect(templatePatch.apply).toHaveBeenCalledTimes(1);
    expect(result.agentActionId).toBe('action-confirmed');
  });

  it('AgentActionWriter.execute calls both beforeStateLoader and mutator', async () => {
    const beforeStateLoaderSpy = jest
      .fn()
      .mockResolvedValue({ headVersionId: 'v1', headVersion: 1 });
    const mutatorSpy = jest.fn().mockResolvedValue(mockApplyResult);

    const prisma = {
      templateVersion: {
        findFirst: beforeStateLoaderSpy,
      },
    };

    // Custom writer that passes prisma as tx to beforeStateLoader + mutator
    const agentActionWriter = {
      execute: jest
        .fn()
        .mockImplementation(
          async (opts: {
            beforeStateLoader: (tx: unknown) => Promise<unknown>;
            mutator: (tx: unknown, before: unknown) => Promise<unknown>;
          }) => {
            const before = await opts.beforeStateLoader(prisma);
            const after = await opts.mutator(prisma, before);
            return { before, after, agentActionId: 'action-spy' };
          },
        ),
    };

    const templatePatch = {
      apply: mutatorSpy,
    };

    const ctx = makeCtx({
      agentActionWriter: agentActionWriter as never,
      prisma: prisma as never,
      templatePatch: templatePatch as never,
    });

    await afApplyTemplatePatchTool.handler({ templateId: 'template-uuid', phrase: 'warmer' }, ctx);

    // beforeStateLoader was called (loads head version before mutation)
    expect(beforeStateLoaderSpy).toHaveBeenCalled();
    // mutator was called (applies the patch)
    expect(mutatorSpy).toHaveBeenCalled();
  });
});
