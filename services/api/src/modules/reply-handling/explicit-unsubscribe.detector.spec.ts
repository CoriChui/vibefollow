import { detectExplicitUnsubscribe } from './explicit-unsubscribe.detector.js';
import fixture from './__fixtures__/explicit-unsubscribe.fixture.json';

describe('detectExplicitUnsubscribe', () => {
  // ── Precision on positive class ─────────────────────────────────────────────
  describe('positive class (must match)', () => {
    const positives: string[] = fixture.positive;

    test.each(positives)('matches: %s', (text) => {
      const result = detectExplicitUnsubscribe(text);
      expect(result.matches).toBe(true);
    });

    it('achieves ≥98% precision on positive class', () => {
      const total = positives.length;
      const matched = positives.filter((t) => detectExplicitUnsubscribe(t).matches).length;
      const precision = matched / total;
      expect(precision).toBeGreaterThanOrEqual(0.98);
    });
  });

  // ── False-positive rate on negative class ───────────────────────────────────
  describe('negative class (must NOT match)', () => {
    const negatives: string[] = fixture.negative;

    it('has false-positive rate ≤2% on negative class', () => {
      const total = negatives.length;
      const falsePositives = negatives.filter((t) => detectExplicitUnsubscribe(t).matches).length;
      const fpRate = falsePositives / total;
      // Log false positives to aid debugging on failure.
      if (fpRate > 0.02) {
        const fps = negatives.filter((t) => detectExplicitUnsubscribe(t).matches);
        console.error('False positives:', fps);
      }
      expect(fpRate).toBeLessThanOrEqual(0.02);
    });
  });

  // ── Adversarial negatives ───────────────────────────────────────────────────
  describe('adversarial negative examples (hedged / conditional language)', () => {
    const adversarial = [
      "I'll unsubscribe later if it doesn't help.",
      "Maybe I'll unsubscribe if things don't improve.",
      'If you keep sending irrelevant content I might unsubscribe.',
      'I almost clicked unsubscribe but I gave it another chance.',
      "One more bad experience and I'll opt out.",
      "If the price goes up I'll have to cancel.",
      "I might stop using the service if it doesn't fit.",
      "Remove the bugs or I'll remove myself.",
      "I'll unsubscribe if you don't improve the product.",
    ];

    test.each(adversarial)('does NOT match (hedged): %s', (text) => {
      expect(detectExplicitUnsubscribe(text).matches).toBe(false);
    });
  });

  // ── Quoted thread stripping ─────────────────────────────────────────────────
  describe('quoted thread stripping', () => {
    it('does NOT match an unsubscribe link buried in a quoted footer', () => {
      const text = [
        'Thanks for your product, I am enjoying it so far.',
        '',
        '> Please click here to unsubscribe from our list.',
        '> To stop receiving emails, click the link below.',
      ].join('\n');
      expect(detectExplicitUnsubscribe(text).matches).toBe(false);
    });

    it('matches when the explicit request is in the non-quoted part', () => {
      const text = ['Please unsubscribe me.', '', '> Previous email content here.'].join('\n');
      expect(detectExplicitUnsubscribe(text).matches).toBe(true);
    });
  });

  // ── Returns matchedRule on positive ─────────────────────────────────────────
  it('returns matchedRule when a match is found', () => {
    const result = detectExplicitUnsubscribe('Please remove me from your mailing list.');
    expect(result.matches).toBe(true);
    expect(result.matchedRule).toBeDefined();
    expect(typeof result.matchedRule).toBe('string');
  });

  it('returns matches=false and no matchedRule for non-matching text', () => {
    const result = detectExplicitUnsubscribe('Thanks for the update, looking forward to more!');
    expect(result.matches).toBe(false);
    expect(result.matchedRule).toBeUndefined();
  });

  // ── Case-insensitivity ───────────────────────────────────────────────────────
  it('is case-insensitive', () => {
    expect(detectExplicitUnsubscribe('STOP SENDING ME EMAILS').matches).toBe(true);
    expect(detectExplicitUnsubscribe('UNSUBSCRIBE ME').matches).toBe(true);
    expect(detectExplicitUnsubscribe('No Me Escribas Más').matches).toBe(true);
  });

  // ── Spanish examples ─────────────────────────────────────────────────────────
  describe('Spanish explicit unsubscribe', () => {
    const positiveEs = [
      'Quiero darme de baja.',
      'Deja de enviarme correos.',
      'Elimíname de tu lista.',
      'Cancelar mi suscripción.',
      'No me escribas más.',
    ];

    test.each(positiveEs)('matches Spanish: %s', (text) => {
      expect(detectExplicitUnsubscribe(text).matches).toBe(true);
    });
  });

  // ── Russian examples ─────────────────────────────────────────────────────────
  describe('Russian explicit unsubscribe', () => {
    const positiveRu = [
      'Не пишите мне больше.',
      'Удалите меня из рассылки.',
      'Отпишите меня, пожалуйста.',
      'Хочу отписаться.',
      'Прекратите присылать мне письма.',
    ];

    test.each(positiveRu)('matches Russian: %s', (text) => {
      expect(detectExplicitUnsubscribe(text).matches).toBe(true);
    });
  });
});
