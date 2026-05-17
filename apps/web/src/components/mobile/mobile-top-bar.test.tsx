import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { MobileTopBar } from './mobile-top-bar';

function renderTopBar(props: Partial<React.ComponentProps<typeof MobileTopBar>> = {}) {
  const merged = {
    projectName: 'Acme',
    projectInitial: 'A',
    onMenuClick: vi.fn(),
    ...props,
  };
  return {
    ...render(
      <MemoryRouter>
        <MobileTopBar {...merged} />
      </MemoryRouter>,
    ),
    onMenuClick: merged.onMenuClick,
  };
}

describe('MobileTopBar', () => {
  it('renders the active project name as visible text', () => {
    renderTopBar({ projectName: 'My Project' });
    expect(screen.getByText('My Project')).toBeInTheDocument();
  });

  it('falls back to an ellipsis when no project name is known', () => {
    renderTopBar({ projectName: null });
    expect(screen.getByText('…')).toBeInTheDocument();
  });

  it('renders the project initial avatar', () => {
    const { container } = renderTopBar({ projectInitial: 'X' });
    expect(container).toHaveTextContent('X');
  });

  it('calls onMenuClick when the hamburger is clicked', () => {
    const { onMenuClick } = renderTopBar();
    fireEvent.click(screen.getByLabelText('Open navigation'));
    expect(onMenuClick).toHaveBeenCalledOnce();
  });

  it('exposes a switcher link to /projects', () => {
    renderTopBar({ projectName: 'Acme' });
    const switchLink = screen.getByRole('link', { name: /switch/i });
    expect(switchLink).toBeInTheDocument();
    expect(switchLink.getAttribute('href')).toBe('/projects');
  });

  it('renders the optional rightSlot when provided', () => {
    renderTopBar({ rightSlot: <button type="button">New</button> });
    expect(screen.getByRole('button', { name: 'New' })).toBeInTheDocument();
  });
});
