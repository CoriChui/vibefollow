/**
 * Tests: ToolCallCard routing for af_propose_template_patch results.
 *
 * Verifies:
 *  - status:preview → mounts TemplatePatchPreview (two iframes)
 *  - status:needs_clarification → mounts inline clarification notice
 *  - Other tools → existing JSON view (no regression)
 */

import { describe, it, expect } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { ToolCallCard } from './ToolCallCard';
import type { ToolCall } from '@/hooks/useChatStream';

const BEFORE_HTML = '<p>Before</p>';
const AFTER_HTML = '<p>After</p>';

function makeProposeTc(result: unknown): ToolCall {
  return {
    toolUseId: 'tu-propose-1',
    name: 'af_propose_template_patch',
    inputDelta: '{"templateId":"tpl-1","phrase":"warmer"}',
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

/** Expand the card to reveal the result body. */
function expandCard() {
  const btn = screen.getByRole('button', { name: /tool call:/i });
  fireEvent.click(btn);
}

describe('ToolCallCard — af_propose_template_patch routing', () => {
  it('status:preview mounts TemplatePatchPreview (two iframes)', () => {
    const { container } = renderCard(
      makeProposeTc({
        status: 'preview',
        beforeHtml: BEFORE_HTML,
        afterHtml: AFTER_HTML,
        patchKind: 'brand_patch',
        slotFillUsed: false,
        phrase: 'warmer',
      }),
    );
    expandCard();
    const iframes = container.querySelectorAll('iframe');
    expect(iframes).toHaveLength(2);
    expect(iframes[0].getAttribute('srcdoc')).toBe(BEFORE_HTML);
    expect(iframes[1].getAttribute('srcdoc')).toBe(AFTER_HTML);
  });

  it('status:preview iframes have sandbox=allow-same-origin (no allow-scripts)', () => {
    const { container } = renderCard(
      makeProposeTc({
        status: 'preview',
        beforeHtml: BEFORE_HTML,
        afterHtml: AFTER_HTML,
        patchKind: 'slot_patch',
        slotFillUsed: true,
        phrase: 'shorter copy',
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

  it('status:needs_clarification mounts inline clarification notice', () => {
    renderCard(
      makeProposeTc({
        status: 'needs_clarification',
        phrase: 'rotate 90 degrees',
      }),
    );
    expandCard();
    expect(screen.getByTestId('needs-clarification-notice')).toBeInTheDocument();
    expect(screen.getByTestId('needs-clarification-notice').textContent).toContain(
      'rotate 90 degrees',
    );
    // No iframes
    expect(document.querySelectorAll('iframe')).toHaveLength(0);
  });

  it('other tool names fall through to JSON view (no regression)', () => {
    renderCard({
      toolUseId: 'tu-other',
      name: 'query_users',
      inputDelta: '{"limit":5}',
      status: 'done',
      result: { data: [{ id: 'u1' }] },
      rowCount: 1,
      ok: true,
    });
    expandCard();
    // No iframes or clarification notice
    expect(document.querySelectorAll('iframe')).toHaveLength(0);
    expect(screen.queryByTestId('needs-clarification-notice')).not.toBeInTheDocument();
    // Raw JSON should be rendered
    expect(screen.getByText(/query_users/i)).toBeInTheDocument();
  });

  it('af_propose_template_patch with unknown status falls through to JSON view', () => {
    renderCard(makeProposeTc({ status: 'unknown_status', phrase: 'test' }));
    expandCard();
    expect(document.querySelectorAll('iframe')).toHaveLength(0);
    expect(screen.queryByTestId('needs-clarification-notice')).not.toBeInTheDocument();
  });

  it('slot_patch + slotFillUsed:true shows Slot-fill badge in preview', () => {
    renderCard(
      makeProposeTc({
        status: 'preview',
        beforeHtml: BEFORE_HTML,
        afterHtml: AFTER_HTML,
        patchKind: 'slot_patch',
        slotFillUsed: true,
        phrase: 'shorter copy',
      }),
    );
    expandCard();
    expect(screen.getByTestId('patch-badge').textContent).toBe('Slot-fill');
  });
});
