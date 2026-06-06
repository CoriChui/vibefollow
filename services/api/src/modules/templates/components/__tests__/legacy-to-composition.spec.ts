import { legacyToComposition, vibeFromLegacy } from '../legacy-to-composition.js';
import { validateComposition } from '../registry.js';

describe('vibeFromLegacy', () => {
  it.each([
    ['editorial-editorial-v1', 'editorial'],
    ['branded_card-branded-card-v1', 'branded-card'],
    ['plain-plain-v1', 'plain'],
    ['minimal-minimal-v1', 'minimal'],
    ['', 'minimal'],
    [undefined, 'minimal'],
  ] as const)('maps "%s" → "%s"', (input, expected) => {
    expect(vibeFromLegacy(input)).toBe(expected);
  });
});

describe('legacyToComposition', () => {
  it.each(['editorial', 'branded-card', 'minimal', 'plain'] as const)(
    'produces a validator-clean composition for %s with full legacy slots',
    (vibe) => {
      const slots = {
        preheader: 'Welcome to the dispatch',
        kicker: 'DISPATCH',
        subject: 'Welcome to StartClaw',
        greeting: 'Hi {{first_name}},',
        body_paragraphs: ['First paragraph.', 'Second paragraph.'],
        cta_label: 'Get started',
        cta_url: 'https://example.com',
        signature: 'Maria',
      };
      const composition = legacyToComposition(slots, vibe);
      expect(validateComposition(composition).errors).toEqual([]);
    },
  );

  it('falls back to placeholders when required slots are missing', () => {
    const composition = legacyToComposition({}, 'minimal');
    expect(validateComposition(composition).errors).toEqual([]);
  });

  it('uses body_with_drop_cap for editorial, plain body otherwise', () => {
    const slots = { body_paragraphs: ['Hello.'] };
    const editorial = legacyToComposition(slots, 'editorial');
    const minimal = legacyToComposition(slots, 'minimal');
    expect(editorial.components.some((c) => c.type === 'body_with_drop_cap')).toBe(true);
    expect(minimal.components.some((c) => c.type === 'body')).toBe(true);
  });

  it('uses cta variant=link for plain, button otherwise', () => {
    const slots = { cta_label: 'Click', cta_url: 'https://example.com' };
    const editorial = legacyToComposition(slots, 'editorial');
    const plain = legacyToComposition(slots, 'plain');
    const editorialCta = editorial.components.find((c) => c.type === 'cta');
    const plainCta = plain.components.find((c) => c.type === 'cta');
    expect(editorialCta && editorialCta.type === 'cta' && editorialCta.variant).toBe('button');
    expect(plainCta && plainCta.type === 'cta' && plainCta.variant).toBe('link');
  });

  it('never lets a "#" cta_url survive as a dead anchor (VibeSEO failure mode)', () => {
    for (const cta_url of ['#', '#start', '', '   ', '/start', 'javascript:alert(1)']) {
      const composition = legacyToComposition({ cta_label: 'Go', cta_url }, 'minimal');
      const cta = composition.components.find((c) => c.type === 'cta');
      const url = cta && cta.type === 'cta' ? cta.url : undefined;
      expect(url).not.toBe('#');
      expect(url).toMatch(/^https?:\/\//);
    }
  });

  it('accepts both body_paragraphs (snake_case) and bodyParagraphs (camelCase)', () => {
    const snake = legacyToComposition({ body_paragraphs: ['A', 'B'] }, 'minimal');
    const camel = legacyToComposition({ bodyParagraphs: ['A', 'B'] }, 'minimal');
    const snakeBody = snake.components.find((c) => c.type === 'body');
    const camelBody = camel.components.find((c) => c.type === 'body');
    expect(snakeBody && snakeBody.type === 'body' && snakeBody.paragraphs).toEqual(['A', 'B']);
    expect(camelBody && camelBody.type === 'body' && camelBody.paragraphs).toEqual(['A', 'B']);
  });
});
