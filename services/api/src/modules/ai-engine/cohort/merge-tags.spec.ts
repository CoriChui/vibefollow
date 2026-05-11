/**
 * Merge-tag substitution tests.
 *
 * Security focus: XSS payloads in trait fields must NEVER reach the rendered
 * HTML body unescaped. Unicode normalization, length caps, and unknown-tag
 * rejection are all tested.
 */

import {
  MERGE_TAG_NAMES,
  resolveSubstitutions,
  substituteHtml,
  substituteSubject,
  substituteText,
  UnknownMergeTagError,
  validateMergeTags,
  type MergeTagContext,
} from './merge-tags.js';

function ctx(overrides: Partial<MergeTagContext> = {}): MergeTagContext {
  return {
    firstName: 'Esme',
    displayName: 'Esme Korhonen',
    planName: 'pro',
    email: 'esme@example.com',
    daysSinceSignup: 3,
    lastActionDone: 'created workspace',
    keyActionsRemaining: ['invite teammates', 'connect integrations'],
    projectName: 'StartClaw',
    founderFirstName: 'Konstantin',
    ctaUrl: 'https://app.startclaw.ai/dashboard',
    ctaText: 'Start automating',
    opener: null,
    ...overrides,
  };
}

describe('resolveSubstitutions', () => {
  it('happy path — every tag resolves to a non-empty value', () => {
    const subs = resolveSubstitutions(ctx());
    for (const tag of MERGE_TAG_NAMES) {
      expect(subs.raw.get(tag)).toBeDefined();
      expect(subs.forHtml.get(tag)).toBeDefined();
      expect(subs.forSubject.get(tag)).toBeDefined();
    }
  });

  describe('first_name fallback chain', () => {
    it('uses firstName when present', () => {
      expect(resolveSubstitutions(ctx()).raw.get('first_name')).toBe('Esme');
    });
    it('falls back to first segment of displayName', () => {
      const r = resolveSubstitutions(ctx({ firstName: null, displayName: 'Esme Korhonen' }));
      expect(r.raw.get('first_name')).toBe('Esme');
    });
    it('falls back to email local-part with title-case', () => {
      const r = resolveSubstitutions(
        ctx({ firstName: null, displayName: null, email: 'esme.korhonen@example.com' }),
      );
      expect(r.raw.get('first_name')).toBe('Esme');
    });
    it('handles + and _ delimiters in email local-part', () => {
      expect(
        resolveSubstitutions(
          ctx({ firstName: null, displayName: null, email: 'esme+test@example.com' }),
        ).raw.get('first_name'),
      ).toBe('Esme');
      expect(
        resolveSubstitutions(
          ctx({ firstName: null, displayName: null, email: 'esme_korhonen@example.com' }),
        ).raw.get('first_name'),
      ).toBe('Esme');
    });
    it('falls back to "there" when everything is null', () => {
      const r = resolveSubstitutions(ctx({ firstName: null, displayName: null, email: null }));
      expect(r.raw.get('first_name')).toBe('there');
    });
  });

  describe('days_since_signup natural-language rendering', () => {
    it.each([
      [0, 'today'],
      [1, 'yesterday'],
      [2, 'a couple days ago'],
      [3, 'a couple days ago'],
      [5, 'a week ago'],
      [7, 'a week ago'],
      [10, 'a couple weeks ago'],
      [14, 'a couple weeks ago'],
      [20, 'a few weeks ago'],
      [30, 'a few weeks ago'],
      [60, 'a while back'],
      [365, 'a while back'],
    ])('%i days → %s', (days, expected) => {
      const r = resolveSubstitutions(ctx({ daysSinceSignup: days }));
      expect(r.raw.get('days_since_signup')).toBe(expected);
    });
  });

  describe('key_actions_remaining oxford-style joiner', () => {
    it('empty → fallback', () => {
      expect(
        resolveSubstitutions(ctx({ keyActionsRemaining: [] })).raw.get('key_actions_remaining'),
      ).toBe('a few key steps');
    });
    it('one item', () => {
      expect(
        resolveSubstitutions(ctx({ keyActionsRemaining: ['invite team'] })).raw.get(
          'key_actions_remaining',
        ),
      ).toBe('invite team');
    });
    it('two items — "X and Y"', () => {
      expect(
        resolveSubstitutions(
          ctx({ keyActionsRemaining: ['invite team', 'connect tools'] }),
        ).raw.get('key_actions_remaining'),
      ).toBe('invite team and connect tools');
    });
    it('three items — oxford comma', () => {
      expect(
        resolveSubstitutions(
          ctx({ keyActionsRemaining: ['invite team', 'connect tools', 'send first'] }),
        ).raw.get('key_actions_remaining'),
      ).toBe('invite team, connect tools, and send first');
    });
  });

  describe('founder_first_name fallback', () => {
    it('takes first segment', () => {
      expect(
        resolveSubstitutions(ctx({ founderFirstName: 'Konstantin Soy' })).raw.get(
          'founder_first_name',
        ),
      ).toBe('Konstantin');
    });
    it('null → "the team"', () => {
      expect(
        resolveSubstitutions(ctx({ founderFirstName: null })).raw.get('founder_first_name'),
      ).toBe('the team');
    });
  });

  describe('opener fallback chain (Lever 3 — Phase 2.2)', () => {
    it('uses opener when Haiku-generated value is present', () => {
      expect(
        resolveSubstitutions(
          ctx({ opener: 'Noticed you signed up Tuesday — quick check-in.' }),
        ).raw.get('opener'),
      ).toBe('Noticed you signed up Tuesday — quick check-in.');
    });
    it('falls back to generic "Hey {first_name} — quick note from {project_name}." when null', () => {
      expect(resolveSubstitutions(ctx({ opener: null })).raw.get('opener')).toBe(
        'Hey Esme — quick note from StartClaw.',
      );
    });
    it('fallback uses "there" when first_name is unresolvable', () => {
      expect(
        resolveSubstitutions(
          ctx({ opener: null, firstName: null, displayName: null, email: null }),
        ).raw.get('opener'),
      ).toBe('Hey there — quick note from StartClaw.');
    });
    it('opener is HTML-escaped in body_html (XSS defense)', () => {
      const subs = resolveSubstitutions(ctx({ opener: '<script>alert(1)</script> Hey there.' }));
      const escaped = subs.forHtml.get('opener') ?? '';
      expect(escaped).not.toContain('<script>');
      expect(escaped).toContain('&lt;script&gt;');
    });
  });
});

describe('Security — HTML escape', () => {
  it('escapes < > " \' & in display_name (XSS payload)', () => {
    // Use display_name directly (vs first_name which would take only the
    // first whitespace-delimited token).
    const subs = resolveSubstitutions(
      ctx({ displayName: `<img src=x onerror=evil>`, firstName: null }),
    );
    const escaped = subs.forHtml.get('display_name') ?? '';
    expect(escaped).not.toContain('<img');
    expect(escaped).toContain('&lt;img');
    expect(escaped).toContain('&gt;');
  });

  it('escapes ampersand in plan_name', () => {
    const subs = resolveSubstitutions(ctx({ planName: 'Pro & Co' }));
    expect(subs.forHtml.get('plan_name')).toBe('Pro &amp; Co');
  });

  it('escapes double-quote (attribute-injection vector)', () => {
    const subs = resolveSubstitutions(ctx({ firstName: 'Bob" onclick="alert(1)' }));
    const escaped = subs.forHtml.get('first_name') ?? '';
    expect(escaped).not.toContain('"');
    expect(escaped).toContain('&quot;');
  });

  it('escapes single-quote', () => {
    const subs = resolveSubstitutions(ctx({ firstName: "O'Brien" }));
    expect(subs.forHtml.get('first_name')).toBe('O&#39;Brien');
  });

  it('does NOT escape raw.cta_url (KB-derived, URL context)', () => {
    const subs = resolveSubstitutions(ctx({ ctaUrl: 'https://app.example.com/?a=1&b=2' }));
    // The raw URL stays as-is. (Email clients accept & directly in href.)
    expect(subs.forHtml.get('raw.cta_url')).toBe('https://app.example.com/?a=1&b=2');
  });

  it('substituteHtml fully escapes XSS in display_name when used in body', () => {
    const subs = resolveSubstitutions(
      ctx({ firstName: '<script>alert(1)</script>', displayName: null }),
    );
    const out = substituteHtml('<p>Hi {{first_name}}!</p>', subs);
    expect(out).toBe('<p>Hi &lt;script&gt;alert(1)&lt;/script&gt;!</p>');
  });
});

describe('Unicode normalization (NFC)', () => {
  it('renders combined-form café (3 codepoints) consistently', () => {
    // NFD form: c, a, f, e + combining acute (U+0301) = 5 codepoints
    const nfd = 'café';
    const subs = resolveSubstitutions(ctx({ firstName: nfd }));
    expect(subs.raw.get('first_name')).toBe('café'.normalize('NFC'));
  });
});

describe('Length caps + truncation', () => {
  it('caps body substitution at 200 chars with ellipsis', () => {
    const long = 'A'.repeat(500);
    const subs = resolveSubstitutions(ctx({ firstName: long }));
    const v = subs.raw.get('first_name') ?? '';
    expect(v.length).toBe(200);
    expect(v.endsWith('…')).toBe(true);
  });

  it('caps subject substitution at 40 chars', () => {
    const long = 'A'.repeat(120);
    const subs = resolveSubstitutions(ctx({ firstName: long }));
    expect((subs.forSubject.get('first_name') ?? '').length).toBeLessThanOrEqual(40);
  });

  it('strips newlines from subject form', () => {
    const subs = resolveSubstitutions(ctx({ firstName: 'Esme\nKorhonen' }));
    expect(subs.forSubject.get('first_name')).not.toContain('\n');
  });
});

describe('Control character handling', () => {
  it('strips NUL + bell + ESC chars', () => {
    const dirty = 'Esme\x00\x07\x1bSecret';
    const subs = resolveSubstitutions(ctx({ firstName: dirty }));
    expect(subs.raw.get('first_name')).toBe('EsmeSecret');
  });

  it('preserves \\n in body context (templates use line breaks)', () => {
    const subs = resolveSubstitutions(ctx({ firstName: 'Line1\nLine2' }));
    expect(subs.raw.get('first_name')).toBe('Line1\nLine2');
  });
});

describe('validateMergeTags', () => {
  it('accepts a template with only known tags', () => {
    expect(() =>
      validateMergeTags('Hi {{first_name}}, your {{plan_name}} is ready.', 'body_text'),
    ).not.toThrow();
  });

  it('rejects an unknown tag', () => {
    expect(() => validateMergeTags('Hi {{first_name_capitalized}}!', 'body_text')).toThrow(
      UnknownMergeTagError,
    );
  });

  it('rejects misspelled tags (typo defense)', () => {
    expect(() => validateMergeTags('Hi {{firstname}}!', 'body_text')).toThrow();
    expect(() => validateMergeTags('Hi {{first.name}}!', 'body_text')).toThrow();
  });

  it('accepts raw.* tags', () => {
    expect(() =>
      validateMergeTags('<a href="{{raw.cta_url}}">{{raw.cta_text}}</a>', 'body_html'),
    ).not.toThrow();
  });

  it('ignores non-tag double-brace patterns (defensive)', () => {
    // Lone `{{` without a closing `}}` should not be parsed as a tag.
    expect(() =>
      validateMergeTags('Code: function f() { return { x: 1 }; }', 'body_text'),
    ).not.toThrow();
  });
});

describe('substituteSubject / substituteHtml / substituteText', () => {
  it('fully substitutes a typical body', () => {
    const subs = resolveSubstitutions(ctx());
    const body =
      'Hi {{first_name}}, you signed up {{days_since_signup}} on your {{plan_name}} plan. ' +
      'You completed {{last_action_done}}. Still pending: {{key_actions_remaining}}. ' +
      '<a href="{{raw.cta_url}}">{{raw.cta_text}}</a> — {{founder_first_name}} at {{project_name}}.';
    const html = substituteHtml(body, subs);
    expect(html).toContain('Esme');
    expect(html).toContain('a couple days ago');
    expect(html).toContain('pro');
    expect(html).toContain('created workspace');
    expect(html).toContain('invite teammates and connect integrations');
    expect(html).toContain('https://app.startclaw.ai/dashboard');
    expect(html).toContain('Start automating');
    expect(html).toContain('Konstantin');
    expect(html).toContain('StartClaw');
  });

  it('subject substitution is shorter than body substitution', () => {
    const longName = 'A'.repeat(120);
    const subs = resolveSubstitutions(ctx({ firstName: longName }));
    const subject = substituteSubject('Welcome, {{first_name}}!', subs);
    const body = substituteText('Hi {{first_name}}', subs);
    expect(subject.length).toBeLessThan(body.length);
  });

  it('substituteHtml escapes; substituteText does not', () => {
    const subs = resolveSubstitutions(ctx({ firstName: '<b>X</b>', displayName: null }));
    expect(substituteHtml('Hi {{first_name}}', subs)).toBe('Hi &lt;b&gt;X&lt;/b&gt;');
    expect(substituteText('Hi {{first_name}}', subs)).toBe('Hi <b>X</b>');
  });

  it('throws when LLM output contains an unknown tag', () => {
    const subs = resolveSubstitutions(ctx());
    expect(() => substituteHtml('Hi {{nope}}', subs)).toThrow(UnknownMergeTagError);
  });

  it('handles repeated tags within the same template', () => {
    const subs = resolveSubstitutions(ctx({ firstName: 'Esme' }));
    expect(substituteText('Hi {{first_name}}, {{first_name}} {{first_name}}!', subs)).toBe(
      'Hi Esme, Esme Esme!',
    );
  });
});
