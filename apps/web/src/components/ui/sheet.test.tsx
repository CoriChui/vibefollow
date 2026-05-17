import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetClose } from './sheet';

// Radix Dialog uses ResizeObserver in some environments — stub it
global.ResizeObserver = vi.fn().mockImplementation(() => ({
  observe: vi.fn(),
  unobserve: vi.fn(),
  disconnect: vi.fn(),
}));

describe('Sheet', () => {
  it('is hidden by default when open is false', () => {
    render(
      <Sheet open={false}>
        <SheetContent>
          <SheetTitle>Test Sheet</SheetTitle>
          <p>Sheet body</p>
        </SheetContent>
      </Sheet>,
    );
    // Radix renders hidden content with data-state=closed or not at all in JSDOM
    // Verify the sheet title is not visible in the accessible tree
    expect(screen.queryByText('Sheet body')).not.toBeInTheDocument();
  });

  it('shows content when open is true', () => {
    render(
      <Sheet open={true}>
        <SheetContent>
          <SheetTitle>Test Sheet</SheetTitle>
          <p>Sheet body</p>
        </SheetContent>
      </Sheet>,
    );
    expect(screen.getByText('Sheet body')).toBeInTheDocument();
  });

  it('is right-anchored — has right-0 class on content', () => {
    render(
      <Sheet open={true}>
        <SheetContent data-testid="sheet-content">
          <SheetTitle>Anchored</SheetTitle>
        </SheetContent>
      </Sheet>,
    );
    const content = screen.getByTestId('sheet-content');
    expect(content.className).toMatch(/right-0/);
  });

  it('calls onOpenChange(false) when Esc key is pressed', async () => {
    const onOpenChange = vi.fn();
    render(
      <Sheet open={true} onOpenChange={onOpenChange}>
        <SheetContent>
          <SheetTitle>Press Esc</SheetTitle>
        </SheetContent>
      </Sheet>,
    );
    fireEvent.keyDown(document.body, { key: 'Escape', code: 'Escape' });
    // Radix calls onOpenChange asynchronously via its close logic
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('renders the bottom-anchored layout when side="bottom"', () => {
    render(
      <Sheet open={true}>
        <SheetContent side="bottom" data-testid="bottom-sheet">
          <SheetTitle>Bottom sheet</SheetTitle>
        </SheetContent>
      </Sheet>,
    );
    const content = screen.getByTestId('bottom-sheet');
    expect(content.className).toMatch(/bottom-0/);
    expect(content.className).toMatch(/rounded-t-\[20px\]/);
    // Should NOT carry the right-anchored full-height class (h-full)
    expect(content.className).not.toMatch(/h-full/);
  });

  it('applies snapPoints[0] as initial height on a bottom sheet', () => {
    render(
      <Sheet open={true}>
        <SheetContent side="bottom" snapPoints={[0.5, 1]} data-testid="snap-sheet">
          <SheetTitle>Half height</SheetTitle>
        </SheetContent>
      </Sheet>,
    );
    const content = screen.getByTestId('snap-sheet');
    expect(content.getAttribute('style') ?? '').toMatch(/50dvh/);
  });

  it('calls onOpenChange(false) when close button is clicked', () => {
    const onOpenChange = vi.fn();
    render(
      <Sheet open={true} onOpenChange={onOpenChange}>
        <SheetContent>
          <SheetHeader>
            <SheetTitle>With Close</SheetTitle>
            <SheetClose aria-label="Close sheet">✕</SheetClose>
          </SheetHeader>
        </SheetContent>
      </Sheet>,
    );
    fireEvent.click(screen.getByLabelText('Close sheet'));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});
