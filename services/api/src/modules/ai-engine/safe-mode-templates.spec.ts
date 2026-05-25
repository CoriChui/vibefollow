/**
 * Unit tests for the safe-mode template builders.
 *
 * These exist to lock down the no-claim contract: every safe-mode
 * email should only reference the founder name, product name, and
 * recipient first name — no product-specific feature claims, no
 * fabricated value props.
 */

import {
  buildSafeModeDraft,
  buildSafeModeTemplate,
  isSafeModeRule,
} from './safe-mode-templates.js';

const CTX = {
  firstName: 'Ada',
  founderName: 'Noel Carter',
  founderEmail: 'noel@acme.io',
  productName: 'AcmeKit',
};

describe('isSafeModeRule', () => {
  it('accepts welcome / onboarding_stall / payment_failed', () => {
    expect(isSafeModeRule('welcome')).toBe(true);
    expect(isSafeModeRule('onboarding_stall')).toBe(true);
    expect(isSafeModeRule('payment_failed')).toBe(true);
  });

  it('rejects feature-claim rules', () => {
    expect(isSafeModeRule('conversion_push')).toBe(false);
    expect(isSafeModeRule('plan_limit_upsell')).toBe(false);
    expect(isSafeModeRule('renewal_reminder')).toBe(false);
    expect(isSafeModeRule('activation_nudge')).toBe(false);
    expect(isSafeModeRule('custom_segment')).toBe(false);
  });
});

describe('buildSafeModeTemplate', () => {
  it('welcome — interpolates first name + founder + product, no other tokens', () => {
    const tpl = buildSafeModeTemplate('welcome', CTX);
    expect(tpl.subject).toBe('Welcome to AcmeKit');
    expect(tpl.body_text).toContain('Hi Ada');
    expect(tpl.body_text).toContain("I'm Noel Carter");
    expect(tpl.body_text).toContain('welcome to AcmeKit');
    expect(tpl.body_text).toContain('— Noel Carter');
    // No leaked placeholders
    expect(tpl.body_text).not.toMatch(/\{[a-zA-Z_]+\}/);
  });

  it('onboarding_stall — subject + body reference product and founder', () => {
    const tpl = buildSafeModeTemplate('onboarding_stall', CTX);
    expect(tpl.subject).toContain('AcmeKit');
    expect(tpl.body_text).toContain('AcmeKit');
    expect(tpl.body_text).toContain('Hi Ada');
    expect(tpl.body_text).toContain('Noel Carter');
  });

  it('payment_failed — sets the dunning subject + body', () => {
    const tpl = buildSafeModeTemplate('payment_failed', CTX);
    expect(tpl.subject).toContain("payment didn't go through");
    expect(tpl.subject).toContain('AcmeKit');
    expect(tpl.body_text).toContain("payment didn't go through");
    expect(tpl.body_text).toContain('Hi Ada');
  });

  it('uses "there" as the greeting fallback when firstName is null/undefined/empty', () => {
    const noFirstName = buildSafeModeTemplate('welcome', { ...CTX, firstName: null });
    expect(noFirstName.body_text).toContain('Hi there');
    const undefinedFirstName = buildSafeModeTemplate('welcome', { ...CTX, firstName: undefined });
    expect(undefinedFirstName.body_text).toContain('Hi there');
    const emptyFirstName = buildSafeModeTemplate('welcome', { ...CTX, firstName: '   ' });
    expect(emptyFirstName.body_text).toContain('Hi there');
  });

  it('falls back to the email local-part when founderName is empty', () => {
    const tpl = buildSafeModeTemplate('welcome', {
      ...CTX,
      founderName: '',
      founderEmail: 'jane@acme.io',
    });
    expect(tpl.body_text).toContain("I'm jane");
  });

  it('escapes HTML in body_html so user-supplied names cannot inject markup', () => {
    const tpl = buildSafeModeTemplate('welcome', {
      ...CTX,
      firstName: 'Ada <script>alert(1)</script>',
    });
    expect(tpl.body_html).not.toContain('<script>');
    expect(tpl.body_html).toContain('&lt;script&gt;');
  });

  it('produces a body_html with <p>-wrapped paragraphs', () => {
    const tpl = buildSafeModeTemplate('welcome', CTX);
    expect(tpl.body_html.startsWith('<p>')).toBe(true);
    expect(tpl.body_html.endsWith('</p>')).toBe(true);
    // Multiple paragraph blocks (greeting / body / sign-off)
    expect(tpl.body_html.match(/<p>/g)?.length).toBeGreaterThan(2);
  });
});

describe('buildSafeModeDraft', () => {
  it('returns an LlmDraftOutput-shaped object with confidence 1.0 and no escalation', () => {
    const draft = buildSafeModeDraft('welcome', CTX);
    expect(draft.confidence).toBe(1.0);
    expect(draft.escalate_to_human).toBe(false);
    expect(draft.escalation_reason).toBeNull();
    expect(draft.cta_text).toBe('');
    expect(draft.cta_url).toBe('');
    expect(draft.subject).toContain('AcmeKit');
    expect(draft.reasoning).toContain('Safe-mode fallback');
  });

  it('defends against an unknown rule by falling back to the welcome shape', () => {
    const draft = buildSafeModeDraft('unknown_rule', CTX);
    expect(draft.subject).toBe('Welcome to AcmeKit');
  });
});
