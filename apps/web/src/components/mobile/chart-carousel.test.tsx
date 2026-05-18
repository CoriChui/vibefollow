import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ChartCarousel } from './chart-carousel';

// ── IntersectionObserver shim ────────────────────────────────────────────────
// JSDOM doesn't ship one. We capture the most-recent instance so individual
// tests can drive `setActiveIndex` by calling the observer's callback
// directly with synthetic entries.

interface CapturedObserver {
  callback: IntersectionObserverCallback;
  options: IntersectionObserverInit | undefined;
  observed: Element[];
}

const capturedObservers: CapturedObserver[] = [];

class IntersectionObserverStub {
  callback: IntersectionObserverCallback;
  options: IntersectionObserverInit | undefined;
  observed: Element[] = [];
  constructor(cb: IntersectionObserverCallback, opts?: IntersectionObserverInit) {
    this.callback = cb;
    this.options = opts;
    capturedObservers.push(this);
  }
  observe(el: Element) {
    this.observed.push(el);
  }
  unobserve(el: Element) {
    this.observed = this.observed.filter((x) => x !== el);
  }
  disconnect() {
    this.observed = [];
  }
  takeRecords(): IntersectionObserverEntry[] {
    return [];
  }
}

beforeEach(() => {
  capturedObservers.length = 0;
  (
    globalThis as unknown as { IntersectionObserver: typeof IntersectionObserverStub }
  ).IntersectionObserver = IntersectionObserverStub;
  // matchMedia mock returns matches:false → useIsBelow('md') is true.
});

afterEach(() => {
  capturedObservers.length = 0;
  vi.restoreAllMocks();
});

describe('<ChartCarousel>', () => {
  it('renders one snap point per child at <md', () => {
    render(
      <ChartCarousel ariaLabel="Performance charts">
        {[<div key="a">Chart A</div>, <div key="b">Chart B</div>, <div key="c">Chart C</div>]}
      </ChartCarousel>,
    );

    // Each child is wrapped in a slide with its index in `data-carousel-index`.
    const slides = document.querySelectorAll('[data-carousel-index]');
    expect(slides).toHaveLength(3);
    expect(screen.getByText('Chart A')).toBeInTheDocument();
    expect(screen.getByText('Chart B')).toBeInTheDocument();
    expect(screen.getByText('Chart C')).toBeInTheDocument();
  });

  it('renders pagination dots — one per child — at <md', () => {
    render(
      <ChartCarousel>
        {[<div key="a">A</div>, <div key="b">B</div>, <div key="c">C</div>]}
      </ChartCarousel>,
    );

    const dots = screen.getAllByRole('tab');
    expect(dots).toHaveLength(3);
    expect(dots[0]).toHaveAttribute('aria-label', 'Go to slide 1 of 3');
    expect(dots[2]).toHaveAttribute('aria-label', 'Go to slide 3 of 3');
  });

  it('hides pagination row when only one slide', () => {
    render(<ChartCarousel>{[<div key="a">Only</div>]}</ChartCarousel>);
    expect(screen.queryByRole('tab')).toBeNull();
  });

  it('clicking a dot scrolls the matching slide into view', async () => {
    const scrollSpy = vi.fn();
    // Stub scrollIntoView on every element so we can assert the call without
    // needing a real layout engine.
    Element.prototype.scrollIntoView =
      scrollSpy as unknown as typeof Element.prototype.scrollIntoView;
    const user = userEvent.setup();

    render(
      <ChartCarousel>
        {[<div key="a">A</div>, <div key="b">B</div>, <div key="c">C</div>]}
      </ChartCarousel>,
    );

    const dots = screen.getAllByRole('tab');
    await user.click(dots[2]);

    expect(scrollSpy).toHaveBeenCalled();
    // Last call should be the synthetic scrollIntoView on the third slide.
    const lastCall = scrollSpy.mock.calls[scrollSpy.mock.calls.length - 1];
    expect(lastCall[0]).toMatchObject({ inline: 'start' });
  });

  it('active dot reflects scroll position via IntersectionObserver', () => {
    render(
      <ChartCarousel>
        {[<div key="a">A</div>, <div key="b">B</div>, <div key="c">C</div>]}
      </ChartCarousel>,
    );

    // First render: index 0 is active.
    let dots = screen.getAllByRole('tab');
    expect(dots[0]).toHaveAttribute('aria-selected', 'true');
    expect(dots[1]).toHaveAttribute('aria-selected', 'false');

    // Synthetically fire intersection callback for slide index 2.
    expect(capturedObservers.length).toBeGreaterThan(0);
    const observer = capturedObservers[capturedObservers.length - 1];
    const slide2 = document.querySelector('[data-carousel-index="2"]');
    expect(slide2).not.toBeNull();

    act(() => {
      observer.callback(
        [
          {
            target: slide2 as Element,
            isIntersecting: true,
            intersectionRatio: 0.95,
            boundingClientRect: {} as DOMRectReadOnly,
            intersectionRect: {} as DOMRectReadOnly,
            rootBounds: null,
            time: 0,
          } as IntersectionObserverEntry,
        ],
        observer as unknown as IntersectionObserver,
      );
    });

    dots = screen.getAllByRole('tab');
    expect(dots[2]).toHaveAttribute('aria-selected', 'true');
    expect(dots[0]).toHaveAttribute('aria-selected', 'false');
  });

  it('every pagination dot is at least 44px tall (touch-target floor)', () => {
    render(<ChartCarousel>{[<div key="a">A</div>, <div key="b">B</div>]}</ChartCarousel>);
    const dots = screen.getAllByRole('tab');
    for (const dot of dots) {
      expect(dot.className).toMatch(/h-11/);
      expect(dot.className).toMatch(/w-11/);
    }
  });
});
