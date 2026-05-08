/**
 * Tests: ToolCallCard routing for v2 component-pipeline preview tools.
 *
 * Verifies:
 *  - status:preview from any af_preview_* tool → mounts TemplatePatchPreview (two iframes).
 *  - Operation badge maps correctly per tool.
 *  - Other tools → existing JSON view (no regression).
 */

import { describe, it, expect } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { ToolCallCard } from './ToolCallCard';
import type { ToolCall } from '@/hooks/useChatStream';

const BEFORE_HTML = '<p>Before</p>';
const AFTER_HTML = '<p>After</p>';

function makePreviewTc(name: string, result: unknown): ToolCall {
  return {
    toolUseId: `tu-${name}`,
    name,
    inputDelta: '{"templateId":"tpl-1"}',
    status: 'done',
    result,
    ok: true,
  };
}

function renderCard(toolCall: ToolCall) {
  return render(
    <MemoryRouter>
      <ToolCallCard toolCall={toolCall} />
    </MemoryRouter>,
  );
}

/** Expand the card to reveal the result body. Idempotent — preview-deliverable
 *  cards auto-expand on mount, so the click is skipped when already open. */
function expandCard() {
  const btn = screen.getByRole('button', { name: /tool call:/i });
  if (btn.getAttribute('aria-expanded') === 'true') return;
  fireEvent.click(btn);
}

describe('ToolCallCard — v2 component-pipeline preview routing', () => {
  it('af_preview_set_component_slot status:preview mounts two iframes', () => {
    const { container } = renderCard(
      makePreviewTc('af_preview_set_component_slot', {
        status: 'preview',
        operation: 'set_slot',
        templateId: 'tpl-1',
        componentId: 'comp-greeting-1',
        beforeHtml: BEFORE_HTML,
        afterHtml: AFTER_HTML,
      }),
    );
    expandCard();
    const iframes = container.querySelectorAll('iframe');
    expect(iframes).toHaveLength(2);
    expect(iframes[0].getAttribute('srcdoc')).toContain(BEFORE_HTML);
    expect(iframes[1].getAttribute('srcdoc')).toContain(AFTER_HTML);
  });

  it('iframes have sandbox=allow-same-origin (no allow-scripts)', () => {
    const { container } = renderCard(
      makePreviewTc('af_preview_set_component_style', {
        status: 'preview',
        operation: 'set_style',
        templateId: 'tpl-1',
        componentId: 'comp-1',
        beforeHtml: BEFORE_HTML,
        afterHtml: AFTER_HTML,
      }),
    );
    expandCard();
    const iframes = container.querySelectorAll('iframe');
    for (const iframe of iframes) {
      const sandbox = iframe.getAttribute('sandbox') ?? '';
      expect(sandbox).toBe('allow-same-origin');
      expect(sandbox).not.toContain('allow-scripts');
    }
  });

  it('set_slot operation renders "Edit text" badge', () => {
    renderCard(
      makePreviewTc('af_preview_set_component_slot', {
        status: 'preview',
        operation: 'set_slot',
        beforeHtml: BEFORE_HTML,
        afterHtml: AFTER_HTML,
      }),
    );
    expandCard();
    expect(screen.getByTestId('patch-badge').textContent).toBe('Edit text');
  });

  it('set_style operation renders "Style" badge', () => {
    renderCard(
      makePreviewTc('af_preview_set_component_style', {
        status: 'preview',
        operation: 'set_style',
        beforeHtml: BEFORE_HTML,
        afterHtml: AFTER_HTML,
      }),
    );
    expandCard();
    expect(screen.getByTestId('patch-badge').textContent).toBe('Style');
  });

  it('add operation renders "Add" badge with the addedType in the description', () => {
    renderCard(
      makePreviewTc('af_preview_add_component', {
        status: 'preview',
        operation: 'add',
        addedType: 'title',
        beforeHtml: BEFORE_HTML,
        afterHtml: AFTER_HTML,
      }),
    );
    expandCard();
    expect(screen.getByTestId('patch-badge').textContent).toBe('Add');
    expect(screen.getByTestId('patch-rationale').textContent).toContain('title');
  });

  it('remove operation renders "Remove" badge', () => {
    renderCard(
      makePreviewTc('af_preview_remove_component', {
        status: 'preview',
        operation: 'remove',
        componentId: 'abc12345-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
        beforeHtml: BEFORE_HTML,
        afterHtml: AFTER_HTML,
      }),
    );
    expandCard();
    expect(screen.getByTestId('patch-badge').textContent).toBe('Remove');
  });

  it('other tool names fall through to JSON view (no regression)', () => {
    renderCard({
      toolUseId: 'tu-other',
      name: 'af_list_users',
      inputDelta: '{"limit":5}',
      status: 'done',
      result: { data: [{ id: 'u1' }] },
      rowCount: 1,
      ok: true,
    });
    expandCard();
    expect(document.querySelectorAll('iframe')).toHaveLength(0);
    expect(screen.getByText(/af_list_users/i)).toBeInTheDocument();
  });

  it('af_preview_* tool with unknown operation falls through to JSON view', () => {
    renderCard(
      makePreviewTc('af_preview_set_component_slot', {
        status: 'preview',
        operation: 'rotate_90_degrees',
        beforeHtml: BEFORE_HTML,
        afterHtml: AFTER_HTML,
      }),
    );
    expandCard();
    expect(document.querySelectorAll('iframe')).toHaveLength(0);
  });
});
