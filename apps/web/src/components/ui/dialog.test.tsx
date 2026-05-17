import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { Dialog, DialogContent, DialogTitle } from './dialog';

global.ResizeObserver = vi.fn().mockImplementation(() => ({
  observe: vi.fn(),
  unobserve: vi.fn(),
  disconnect: vi.fn(),
}));

// Helper: install a matchMedia stub returning the desired "below md?" answer.
function setBelowMd(belowMd: boolean) {
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    configurable: true,
    value: (query: string) => {
      // `useIsBelow('md')` queries `(min-width: 768px)` and returns
      // `!mql.matches`. We want belowMd === true → matches=false.
      const mdQuery = '(min-width: 768px)';
      const matches = query === mdQuery ? !belowMd : false;
      return {
        matches,
        media: query,
        onchange: null,
        addEventListener: () => {},
        removeEventListener: () => {},
        addListener: () => {},
        removeListener: () => {},
        dispatchEvent: () => false,
      };
    },
  });
}

describe('Dialog', () => {
  beforeEach(() => {
    setBelowMd(false);
  });

  it('renders content when open', () => {
    render(
      <Dialog open>
        <DialogContent>
          <DialogTitle>Hello</DialogTitle>
        </DialogContent>
      </Dialog>,
    );
    expect(screen.getByText('Hello')).toBeInTheDocument();
  });

  it('uses the centered layout above md regardless of mobileVariant', () => {
    setBelowMd(false);
    render(
      <Dialog open>
        <DialogContent mobileVariant="sheet" data-testid="content">
          <DialogTitle>Desktop dialog</DialogTitle>
        </DialogContent>
      </Dialog>,
    );
    const content = screen.getByTestId('content');
    // Centered layout positions via translate-x-[-50%] / left-[50%]
    expect(content.className).toMatch(/left-\[50%\]/);
  });

  it('uses the bottom-sheet layout below md when mobileVariant="sheet"', () => {
    setBelowMd(true);
    render(
      <Dialog open>
        <DialogContent mobileVariant="sheet" data-testid="content">
          <DialogTitle>Mobile sheet</DialogTitle>
        </DialogContent>
      </Dialog>,
    );
    const content = screen.getByTestId('content');
    expect(content.className).toMatch(/bottom-0/);
    expect(content.className).toMatch(/rounded-t-\[20px\]/);
  });

  it('uses the fullscreen layout below md when mobileVariant="fullscreen"', () => {
    setBelowMd(true);
    render(
      <Dialog open>
        <DialogContent mobileVariant="fullscreen" data-testid="content">
          <DialogTitle>Fullscreen</DialogTitle>
        </DialogContent>
      </Dialog>,
    );
    const content = screen.getByTestId('content');
    expect(content.className).toMatch(/inset-0/);
    expect(content.className).toMatch(/h-\[100dvh\]/);
  });

  it('keeps the centered layout below md when mobileVariant="centered"', () => {
    setBelowMd(true);
    render(
      <Dialog open>
        <DialogContent mobileVariant="centered" data-testid="content">
          <DialogTitle>Forced centered</DialogTitle>
        </DialogContent>
      </Dialog>,
    );
    const content = screen.getByTestId('content');
    expect(content.className).toMatch(/left-\[50%\]/);
  });

  it('calls onOpenChange(false) on Escape', () => {
    const onOpenChange = vi.fn();
    render(
      <Dialog open onOpenChange={onOpenChange}>
        <DialogContent>
          <DialogTitle>Closable</DialogTitle>
        </DialogContent>
      </Dialog>,
    );
    fireEvent.keyDown(document.body, { key: 'Escape', code: 'Escape' });
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});
