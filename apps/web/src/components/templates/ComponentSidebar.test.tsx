/**
 * ComponentSidebar smoke tests — verify the sidebar mounts, fetches the
 * composition on open, and renders a row per component. Mutation paths
 * (slot save / add / remove) are integration-tested via the controller
 * spec on the backend; the sidebar's interaction tests cover route
 * wiring at the API-client level (mocked) plus the optional-component
 * add flow.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ComponentSidebar } from './ComponentSidebar';
import type { Composition } from '@/lib/api/templates';

vi.mock('@/lib/api/templates', () => ({
  getComposition: vi.fn(),
  patchComponentSlot: vi.fn(),
  patchComponentStyle: vi.fn(),
  addComponent: vi.fn(),
  removeComponent: vi.fn(),
}));

const templates = await import('@/lib/api/templates');

const PROJECT_ID = 'proj-1';
const TEMPLATE_ID = 'tpl-1';

function makeComposition(): Composition {
  return {
    vibe: 'minimal',
    components: [
      { id: 'c1', type: 'preheader', text: 'Welcome to the app' },
      { id: 'c2', type: 'greeting', text: 'Hi {{first_name}},' },
      { id: 'c3', type: 'body', paragraphs: ['First paragraph.', 'Second paragraph.'] },
      {
        id: 'c4',
        type: 'cta',
        variant: 'button',
        label: 'Get started',
        url: 'https://example.com',
      },
      { id: 'c5', type: 'signature', name: 'Maria' },
      { id: 'c6', type: 'footer' },
    ],
  };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('ComponentSidebar', () => {
  it('fetches and lists every component in canonical order when opened', async () => {
    vi.mocked(templates.getComposition).mockResolvedValue({
      data: { composition: makeComposition(), headVersionId: 'v1' },
    });

    render(
      <ComponentSidebar
        projectId={PROJECT_ID}
        templateId={TEMPLATE_ID}
        templateName="minimal-minimal-v1"
        open
        onOpenChange={() => {}}
      />,
    );

    await waitFor(() => {
      expect(screen.getByTestId('component-list')).toBeInTheDocument();
    });

    expect(templates.getComposition).toHaveBeenCalledWith(PROJECT_ID, TEMPLATE_ID);
    expect(screen.getByTestId('component-row-preheader')).toBeInTheDocument();
    expect(screen.getByTestId('component-row-greeting')).toBeInTheDocument();
    expect(screen.getByTestId('component-row-body')).toBeInTheDocument();
    expect(screen.getByTestId('component-row-cta')).toBeInTheDocument();
    expect(screen.getByTestId('component-row-signature')).toBeInTheDocument();
    expect(screen.getByTestId('component-row-footer')).toBeInTheDocument();
  });

  it('does not fetch when closed', () => {
    render(
      <ComponentSidebar
        projectId={PROJECT_ID}
        templateId={TEMPLATE_ID}
        templateName="minimal-minimal-v1"
        open={false}
        onOpenChange={() => {}}
      />,
    );
    expect(templates.getComposition).not.toHaveBeenCalled();
  });

  it('shows a Remove control on optional components only', async () => {
    const composition = makeComposition();
    composition.components.splice(2, 0, {
      id: 'c-title',
      type: 'title',
      text: 'Welcome aboard',
    });
    vi.mocked(templates.getComposition).mockResolvedValue({
      data: { composition, headVersionId: 'v1' },
    });

    render(
      <ComponentSidebar
        projectId={PROJECT_ID}
        templateId={TEMPLATE_ID}
        templateName="minimal-minimal-v1"
        open
        onOpenChange={() => {}}
      />,
    );

    await waitFor(() => {
      expect(screen.getByTestId('component-row-title')).toBeInTheDocument();
    });

    // Title is optional → has a Remove button
    expect(screen.getByRole('button', { name: /remove title component/i })).toBeInTheDocument();
    // Greeting is required → no remove button
    expect(screen.queryByRole('button', { name: /remove greeting component/i })).toBeNull();
    // Body variant is required → no remove button
    expect(screen.queryByRole('button', { name: /remove body component/i })).toBeNull();
    // Footer is required → no remove button
    expect(screen.queryByRole('button', { name: /remove footer component/i })).toBeNull();
  });

  it('add-component select offers only vibe-allowed types not already present', async () => {
    vi.mocked(templates.getComposition).mockResolvedValue({
      data: { composition: makeComposition(), headVersionId: 'v1' },
    });

    render(
      <ComponentSidebar
        projectId={PROJECT_ID}
        templateId={TEMPLATE_ID}
        templateName="minimal-minimal-v1"
        open
        onOpenChange={() => {}}
      />,
    );

    await waitFor(() => {
      expect(screen.getByLabelText(/component type to add/i)).toBeInTheDocument();
    });

    // Open the select by clicking its trigger.
    const trigger = screen.getByLabelText(/component type to add/i);
    await userEvent.click(trigger);

    // Minimal allows: title, ps. Both not yet present → both listed.
    await waitFor(() => {
      expect(screen.getByRole('option', { name: 'Title' })).toBeInTheDocument();
    });
    expect(screen.getByRole('option', { name: 'PS' })).toBeInTheDocument();

    // Pull-quote is editorial-only — should not appear here.
    expect(screen.queryByRole('option', { name: 'Pull quote' })).toBeNull();
  });

  it('renders style-overrides editor for non-footer components', async () => {
    vi.mocked(templates.getComposition).mockResolvedValue({
      data: { composition: makeComposition(), headVersionId: 'v1' },
    });

    render(
      <ComponentSidebar
        projectId={PROJECT_ID}
        templateId={TEMPLATE_ID}
        templateName="minimal-minimal-v1"
        open
        onOpenChange={() => {}}
      />,
    );

    await waitFor(() => {
      expect(screen.getByTestId('component-row-greeting')).toBeInTheDocument();
    });

    // Expand the greeting row → style-overrides toggle present, not for footer.
    await userEvent.click(screen.getByTestId('component-row-greeting').querySelector('button')!);
    expect(screen.getByTestId('style-toggle-greeting')).toBeInTheDocument();

    await userEvent.click(screen.getByTestId('component-row-footer').querySelector('button')!);
    expect(screen.queryByTestId('style-toggle-footer')).toBeNull();
  });

  it('Eyebrow row shows variant switcher when present', async () => {
    const composition = makeComposition();
    composition.vibe = 'editorial';
    // Minimal vibe doesn't allow eyebrow; switch to editorial which does.
    composition.components.splice(1, 0, {
      id: 'c-eyebrow',
      type: 'eyebrow',
      variant: 'label',
      label: 'DISPATCH',
    });
    vi.mocked(templates.getComposition).mockResolvedValue({
      data: { composition, headVersionId: 'v1' },
    });

    render(
      <ComponentSidebar
        projectId={PROJECT_ID}
        templateId={TEMPLATE_ID}
        templateName="editorial-editorial-v1"
        open
        onOpenChange={() => {}}
      />,
    );

    await waitFor(() => {
      expect(screen.getByTestId('component-row-eyebrow')).toBeInTheDocument();
    });
    await userEvent.click(screen.getByTestId('component-row-eyebrow').querySelector('button')!);
    expect(screen.getByLabelText('Label')).toBeInTheDocument();
    expect(screen.getByLabelText('Logo')).toBeInTheDocument();
    expect(screen.getByLabelText('Brand name')).toBeInTheDocument();
  });

  it('Hero row shows imageUrl/alt/linkUrl inputs', async () => {
    const composition = makeComposition();
    composition.vibe = 'branded-card';
    composition.components.splice(1, 0, {
      id: 'c-hero',
      type: 'hero',
      imageUrl: 'https://example.com/hero.png',
      alt: 'Hero image',
    });
    vi.mocked(templates.getComposition).mockResolvedValue({
      data: { composition, headVersionId: 'v1' },
    });

    render(
      <ComponentSidebar
        projectId={PROJECT_ID}
        templateId={TEMPLATE_ID}
        templateName="branded_card-branded-card-v1"
        open
        onOpenChange={() => {}}
      />,
    );

    await waitFor(() => {
      expect(screen.getByTestId('component-row-hero')).toBeInTheDocument();
    });
    await userEvent.click(screen.getByTestId('component-row-hero').querySelector('button')!);
    expect(screen.getByPlaceholderText(/image url/i)).toBeInTheDocument();
    expect(screen.getByPlaceholderText(/alt text/i)).toBeInTheDocument();
    expect(screen.getByPlaceholderText(/click-through url/i)).toBeInTheDocument();
  });
});
