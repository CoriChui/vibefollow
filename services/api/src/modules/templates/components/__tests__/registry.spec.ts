/**
 * Validator tests — one negative case per ValidationErrorCode plus a
 * happy-path positive case per vibe. The composer + chat tools rely on
 * the validator to keep illegal compositions out of the persisted layer,
 * so each error code must have at least one test asserting it triggers.
 */

import { validateComposition } from '../registry.js';
import type {
  Component,
  Composition,
  CtaComponent,
  PreheaderComponent,
  GreetingComponent,
  BodyComponent,
  SignatureComponent,
  FooterComponent,
  PullQuoteComponent,
  TitleComponent,
} from '../types.js';

const id = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

function preheader(text = 'Welcome to the dispatch'): PreheaderComponent {
  return { id: id(1), type: 'preheader', text };
}
function greeting(text = 'Hi {{first_name}},'): GreetingComponent {
  return { id: id(2), type: 'greeting', text };
}
function body(paragraphs = ['Para one.', 'Para two.']): BodyComponent {
  return { id: id(3), type: 'body', paragraphs };
}
function cta(
  variant: 'button' | 'link' = 'button',
  secondaryLink?: { label: string; url: string },
): CtaComponent {
  return {
    id: id(4),
    type: 'cta',
    variant,
    label: 'Get started',
    url: 'https://example.com',
    ...(secondaryLink ? { secondaryLink } : {}),
  };
}
function signature(name = 'Maria'): SignatureComponent {
  return { id: id(5), type: 'signature', name };
}
function footer(): FooterComponent {
  return { id: id(6), type: 'footer' };
}

/** Minimal valid composition for the requested vibe. */
function validComposition(vibe: Composition['vibe']): Composition {
  if (vibe === 'plain') {
    return {
      vibe,
      components: [preheader(), greeting(), body(), cta('link'), signature(), footer()],
    };
  }
  return {
    vibe,
    components: [preheader(), greeting(), body(), cta('button'), signature(), footer()],
  };
}

describe('validateComposition — happy paths', () => {
  it.each(['editorial', 'branded-card', 'minimal', 'plain'] as const)(
    'accepts the minimum valid composition for vibe "%s"',
    (vibe) => {
      const result = validateComposition(validComposition(vibe));
      expect(result.errors).toEqual([]);
      expect(result.ok).toBe(true);
    },
  );
});

describe('validateComposition — error codes', () => {
  it('flags missing_required when greeting is absent', () => {
    const c: Composition = {
      vibe: 'minimal',
      components: [preheader(), body(), cta('button'), signature(), footer()],
    };
    const r = validateComposition(c);
    expect(
      r.errors.some((e) => e.code === 'missing_required' && e.componentType === 'greeting'),
    ).toBe(true);
  });

  it('flags forbidden_component when pull_quote appears in branded-card', () => {
    const pq: PullQuoteComponent = { id: id(7), type: 'pull_quote', quote: 'Real browser actions' };
    const c: Composition = {
      vibe: 'branded-card',
      components: [preheader(), greeting(), body(), pq, cta('button'), signature(), footer()],
    };
    const r = validateComposition(c);
    expect(
      r.errors.some((e) => e.code === 'forbidden_component' && e.componentType === 'pull_quote'),
    ).toBe(true);
  });

  it('flags multiple_body_variants when body and bullet_list both present', () => {
    const c: Composition = {
      vibe: 'branded-card',
      components: [
        preheader(),
        greeting(),
        body(),
        { id: id(8), type: 'bullet_list', items: ['One', 'Two'] },
        cta('button'),
        signature(),
        footer(),
      ],
    };
    const r = validateComposition(c);
    expect(r.errors.some((e) => e.code === 'multiple_body_variants')).toBe(true);
  });

  it('flags no_body_variant when no body component exists', () => {
    const c: Composition = {
      vibe: 'minimal',
      components: [preheader(), greeting(), cta('button'), signature(), footer()],
    };
    const r = validateComposition(c);
    expect(r.errors.some((e) => e.code === 'no_body_variant')).toBe(true);
  });

  it('flags duplicate_component_type when two greetings appear', () => {
    const c: Composition = {
      vibe: 'minimal',
      components: [
        preheader(),
        greeting('Hi'),
        { ...greeting('Hello'), id: id(99) },
        body(),
        cta('button'),
        signature(),
        footer(),
      ],
    };
    const r = validateComposition(c);
    expect(r.errors.some((e) => e.code === 'duplicate_component_type')).toBe(true);
  });

  it('flags secondary_link_on_non_card when CTA has secondaryLink in editorial', () => {
    const c: Composition = {
      vibe: 'editorial',
      components: [
        preheader(),
        greeting(),
        body(),
        cta('button', { label: 'Demo', url: 'https://example.com/demo' }),
        signature(),
        footer(),
      ],
    };
    const r = validateComposition(c);
    expect(r.errors.some((e) => e.code === 'secondary_link_on_non_card')).toBe(true);
  });

  it('accepts secondaryLink in branded-card', () => {
    const c: Composition = {
      vibe: 'branded-card',
      components: [
        preheader(),
        greeting(),
        body(),
        cta('button', { label: 'Schedule a demo', url: 'https://example.com/demo' }),
        signature(),
        footer(),
      ],
    };
    expect(validateComposition(c).errors).toEqual([]);
  });

  it('flags cta_link_variant_outside_plain when editorial uses link variant', () => {
    const c: Composition = {
      vibe: 'editorial',
      components: [preheader(), greeting(), body(), cta('link'), signature(), footer()],
    };
    const r = validateComposition(c);
    expect(r.errors.some((e) => e.code === 'cta_link_variant_outside_plain')).toBe(true);
  });

  it('flags cta_button_variant_in_plain when plain uses button variant', () => {
    const c: Composition = {
      vibe: 'plain',
      components: [preheader(), greeting(), body(), cta('button'), signature(), footer()],
    };
    const r = validateComposition(c);
    expect(r.errors.some((e) => e.code === 'cta_button_variant_in_plain')).toBe(true);
  });

  it('flags preheader_not_first when greeting precedes preheader', () => {
    const c: Composition = {
      vibe: 'minimal',
      components: [greeting(), preheader(), body(), cta('button'), signature(), footer()],
    };
    const r = validateComposition(c);
    expect(r.errors.some((e) => e.code === 'preheader_not_first')).toBe(true);
  });

  it('flags footer_not_last when signature follows footer', () => {
    const c: Composition = {
      vibe: 'minimal',
      components: [preheader(), greeting(), body(), cta('button'), footer(), signature()],
    };
    const r = validateComposition(c);
    expect(r.errors.some((e) => e.code === 'footer_not_last')).toBe(true);
  });

  it('flags wrong_order when title comes after greeting', () => {
    const title: TitleComponent = { id: id(10), type: 'title', text: 'Welcome' };
    const c: Composition = {
      vibe: 'minimal',
      components: [preheader(), greeting(), title, body(), cta('button'), signature(), footer()],
    };
    const r = validateComposition(c);
    expect(r.errors.some((e) => e.code === 'wrong_order')).toBe(true);
  });

  it('flags exceeded_max_components when plain has 8 components (max 7)', () => {
    const extras: Component[] = [
      { id: id(11), type: 'title', text: 'A' },
      { id: id(12), type: 'ps', text: 'PS line' },
    ];
    const c: Composition = {
      vibe: 'plain',
      components: [preheader(), ...extras, greeting(), body(), cta('link'), signature(), footer()],
    };
    const r = validateComposition(c);
    expect(r.errors.some((e) => e.code === 'exceeded_max_components')).toBe(true);
  });

  it('flags empty_required_slot when CTA label is empty', () => {
    const c: Composition = {
      vibe: 'minimal',
      components: [
        preheader(),
        greeting(),
        body(),
        { ...cta('button'), label: '' },
        signature(),
        footer(),
      ],
    };
    const r = validateComposition(c);
    expect(
      r.errors.some((e) => e.code === 'empty_required_slot' && e.componentType === 'cta'),
    ).toBe(true);
  });
});
