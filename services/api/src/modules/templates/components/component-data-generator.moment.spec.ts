import { buildStarterUserText } from './component-data-generator.service.js';

describe('buildStarterUserText', () => {
  it('includes the vibe, product facts, and the moment instruction', () => {
    const text = buildStarterUserText(
      'minimal',
      '#B14F2B',
      '\nProduct facts: x: y',
      'TRIAL-ENDING NUDGE COPY',
    );
    expect(text).toContain('minimal');
    expect(text).toContain('Product facts: x: y');
    expect(text).toContain('TRIAL-ENDING NUDGE COPY');
  });

  it('works with no product facts and no moment (back-compat default welcome framing)', () => {
    const text = buildStarterUserText('plain', '#000000', '', '');
    expect(text).toContain('plain');
    expect(text).toContain('welcoming'); // existing default framing retained
  });
});
