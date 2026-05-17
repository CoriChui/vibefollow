import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { MobileDrawer } from './mobile-drawer';

global.ResizeObserver = vi.fn().mockImplementation(() => ({
  observe: vi.fn(),
  unobserve: vi.fn(),
  disconnect: vi.fn(),
}));

describe('MobileDrawer', () => {
  it('renders children when open', () => {
    render(
      <MobileDrawer open onOpenChange={() => {}}>
        <nav>Drawer body</nav>
      </MobileDrawer>,
    );
    expect(screen.getByText('Drawer body')).toBeInTheDocument();
  });

  it('does not render children when closed', () => {
    render(
      <MobileDrawer open={false} onOpenChange={() => {}}>
        <nav>Drawer body</nav>
      </MobileDrawer>,
    );
    expect(screen.queryByText('Drawer body')).not.toBeInTheDocument();
  });

  it('calls onOpenChange(false) when Escape key is pressed', () => {
    const onOpenChange = vi.fn();
    render(
      <MobileDrawer open onOpenChange={onOpenChange}>
        <nav>Drawer body</nav>
      </MobileDrawer>,
    );
    fireEvent.keyDown(document.body, { key: 'Escape', code: 'Escape' });
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('applies the accessible label as aria-label on the dialog content', () => {
    render(
      <MobileDrawer open onOpenChange={() => {}} ariaLabel="Mobile nav">
        <nav>Body</nav>
      </MobileDrawer>,
    );
    expect(screen.getByLabelText('Mobile nav')).toBeInTheDocument();
  });

  it('locks document.documentElement overflow while open', () => {
    document.documentElement.style.overflow = 'auto';
    const { unmount } = render(
      <MobileDrawer open onOpenChange={() => {}}>
        <nav>Body</nav>
      </MobileDrawer>,
    );
    expect(document.documentElement.style.overflow).toBe('hidden');
    unmount();
    // After unmount the cleanup runs and overflow is restored.
    expect(document.documentElement.style.overflow).toBe('auto');
  });

  it('restores overflow when transitioning open → closed', () => {
    document.documentElement.style.overflow = '';
    const { rerender } = render(
      <MobileDrawer open onOpenChange={() => {}}>
        <nav>Body</nav>
      </MobileDrawer>,
    );
    expect(document.documentElement.style.overflow).toBe('hidden');
    rerender(
      <MobileDrawer open={false} onOpenChange={() => {}}>
        <nav>Body</nav>
      </MobileDrawer>,
    );
    expect(document.documentElement.style.overflow).toBe('');
  });
});
