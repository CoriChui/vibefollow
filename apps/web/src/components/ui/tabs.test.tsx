import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { Tabs, type TabDef } from './tabs';

const TABS: TabDef[] = [
  { value: 'general', label: 'General' },
  { value: 'sending', label: 'Sending' },
  { value: 'developers', label: 'Developers' },
];

describe('Tabs', () => {
  it('renders all tab buttons with role=tab', () => {
    render(<Tabs tabs={TABS}>{(active) => <div data-testid="active">{active}</div>}</Tabs>);
    expect(screen.getAllByRole('tab')).toHaveLength(3);
  });

  it('selects the first tab by default', () => {
    render(<Tabs tabs={TABS}>{(active) => <div data-testid="active">{active}</div>}</Tabs>);
    expect(screen.getByTestId('active')).toHaveTextContent('general');
  });

  it('switches active tab on click and brings it into view', () => {
    const scrollSpy = vi.fn();
    Element.prototype.scrollIntoView = scrollSpy;
    render(<Tabs tabs={TABS}>{(active) => <div data-testid="active">{active}</div>}</Tabs>);
    fireEvent.click(screen.getByRole('tab', { name: 'Developers' }));
    expect(screen.getByTestId('active')).toHaveTextContent('developers');
    expect(scrollSpy).toHaveBeenCalled();
  });

  it('applies scroll-snap classes on the tablist for <md', () => {
    render(<Tabs tabs={TABS}>{() => <div />}</Tabs>);
    const list = screen.getByRole('tablist');
    expect(list.className).toMatch(/overflow-x-auto/);
    expect(list.className).toMatch(/scroll-snap-type:x_mandatory/);
  });

  it('applies scroll-snap-align:start on each trigger', () => {
    render(<Tabs tabs={TABS}>{() => <div />}</Tabs>);
    const tabs = screen.getAllByRole('tab');
    for (const t of tabs) {
      expect(t.className).toMatch(/scroll-snap-align:start/);
    }
  });
});
