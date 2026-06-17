import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { EventChips } from './event-chips';
import type { DemoEvent } from '@/lib/demo-client';

const events: DemoEvent[] = [
  { key: 'signed_up', label: 'Signed up', triggerRule: 'welcome' },
  { key: 'upgraded', label: 'Upgraded', triggerRule: 'feature_adopted' },
  { key: 'inactive', label: 'Inactive 14d', triggerRule: 'inactive' },
];

function setup(overrides?: Partial<Parameters<typeof EventChips>[0]>) {
  const onSelect = vi.fn();
  const onChange = vi.fn();
  render(
    <EventChips
      events={events}
      selected="signed_up"
      onSelect={onSelect}
      onChange={onChange}
      {...overrides}
    />,
  );
  return { onSelect, onChange };
}

describe('EventChips', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders all event chips', () => {
    setup();
    expect(screen.getByText('Signed up')).toBeInTheDocument();
    expect(screen.getByText('Upgraded')).toBeInTheDocument();
    expect(screen.getByText('Inactive 14d')).toBeInTheDocument();
  });

  it('calls onSelect when a chip is clicked', async () => {
    const user = userEvent.setup();
    const { onSelect } = setup();

    await user.click(screen.getByText('Upgraded'));
    expect(onSelect).toHaveBeenCalledWith('upgraded');
  });

  it('shows "Add event" button', () => {
    setup();
    expect(screen.getByRole('button', { name: /add event/i })).toBeInTheDocument();
  });

  it('shows edit button on hover (aria-label)', () => {
    setup();
    // Edit buttons are in DOM but visually hidden — check they exist via aria-label
    expect(screen.getByRole('button', { name: /edit signed up/i })).toBeInTheDocument();
  });

  it('shows remove button for events when more than one event exists', () => {
    setup();
    expect(screen.getByRole('button', { name: /remove upgraded/i })).toBeInTheDocument();
  });

  it('calls onChange with filtered list when remove is clicked', async () => {
    const user = userEvent.setup();
    const { onChange } = setup();

    await user.click(screen.getByRole('button', { name: /remove upgraded/i }));
    expect(onChange).toHaveBeenCalledOnce();
    const nextEvents = onChange.mock.calls[0][0] as DemoEvent[];
    expect(nextEvents.find((e) => e.key === 'upgraded')).toBeUndefined();
    expect(nextEvents).toHaveLength(2);
  });

  it('enters edit mode when edit button is clicked', async () => {
    const user = userEvent.setup();
    setup();

    await user.click(screen.getByRole('button', { name: /edit signed up/i }));

    // Should show a save button and input with the current label
    expect(screen.getByRole('button', { name: /^save$/i })).toBeInTheDocument();
    const input = screen.getByRole('textbox', { name: /event label/i });
    expect(input).toHaveValue('Signed up');
  });

  it('does not show a trigger-rule dropdown in edit mode', async () => {
    const user = userEvent.setup();
    setup();

    await user.click(screen.getByRole('button', { name: /edit signed up/i }));

    expect(screen.queryByRole('combobox', { name: /trigger rule/i })).not.toBeInTheDocument();
  });

  it('calls onChange with updated label when saved, preserving the original triggerRule', async () => {
    const user = userEvent.setup();
    const { onChange } = setup();

    await user.click(screen.getByRole('button', { name: /edit signed up/i }));
    const input = screen.getByRole('textbox', { name: /event label/i });
    await user.clear(input);
    await user.type(input, 'New label');
    await user.click(screen.getByRole('button', { name: /^save$/i }));

    expect(onChange).toHaveBeenCalledOnce();
    const nextEvents = onChange.mock.calls[0][0] as DemoEvent[];
    const updated = nextEvents.find((e) => e.key === 'signed_up');
    expect(updated?.label).toBe('New label');
    // Original triggerRule must be preserved — not changed by the edit flow
    expect(updated?.triggerRule).toBe('welcome');
  });

  it('cancels edit without calling onChange when Cancel is clicked', async () => {
    const user = userEvent.setup();
    const { onChange } = setup();

    await user.click(screen.getByRole('button', { name: /edit signed up/i }));
    await user.click(screen.getByRole('button', { name: /^cancel$/i }));

    expect(onChange).not.toHaveBeenCalled();
    // Edit UI should be gone
    expect(screen.queryByRole('button', { name: /^save$/i })).not.toBeInTheDocument();
  });

  it('shows add event form when + button is clicked', async () => {
    const user = userEvent.setup();
    setup();

    await user.click(screen.getByRole('button', { name: /add event/i }));
    expect(screen.getByRole('textbox', { name: /new event label/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^add$/i })).toBeInTheDocument();
  });

  it('does not show a trigger-rule dropdown in the add form', async () => {
    const user = userEvent.setup();
    setup();

    await user.click(screen.getByRole('button', { name: /add event/i }));

    expect(screen.queryByRole('combobox', { name: /trigger rule/i })).not.toBeInTheDocument();
  });

  it('calls onChange with a new event using triggerRule "custom_segment" when Add form is submitted', async () => {
    const user = userEvent.setup();
    const { onChange, onSelect } = setup();

    await user.click(screen.getByRole('button', { name: /add event/i }));
    const input = screen.getByRole('textbox', { name: /new event label/i });
    await user.type(input, 'Churned');
    await user.click(screen.getByRole('button', { name: /^add$/i }));

    expect(onChange).toHaveBeenCalledOnce();
    const nextEvents = onChange.mock.calls[0][0] as DemoEvent[];
    const added = nextEvents.find((e) => e.label === 'Churned');
    expect(added).toBeDefined();
    // Must be the valid backend TriggerRule value, not 'custom' (which 400s)
    expect(added?.triggerRule).toBe('custom_segment');
    // Also calls onSelect with the new event key
    expect(onSelect).toHaveBeenCalledWith(added?.key);
  });

  it('does not show remove button when only one event exists', () => {
    setup({
      events: [{ key: 'only', label: 'Only event', triggerRule: 'welcome' }],
      selected: 'only',
    });
    expect(screen.queryByRole('button', { name: /remove only event/i })).not.toBeInTheDocument();
  });
});
