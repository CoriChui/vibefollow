/**
 * Unit tests for SYSTEM_INSTRUCTION.
 * TZ=UTC enforced by jest.setup.cjs.
 */

import { SYSTEM_INSTRUCTION } from './system-prompt.js';

describe('SYSTEM_INSTRUCTION', () => {
  it("contains the literal substring 'never identify yourself as AI'", () => {
    expect(SYSTEM_INSTRUCTION).toContain('never identify yourself as AI');
  });

  it("contains the literal substring 'no fake urgency'", () => {
    expect(SYSTEM_INSTRUCTION).toContain('no fake urgency');
  });

  it("contains the literal substring 'never invent features'", () => {
    expect(SYSTEM_INSTRUCTION).toContain('never invent features');
  });

  it("lists exactly 'one CTA'", () => {
    expect(SYSTEM_INSTRUCTION).toContain('one CTA');
  });

  it("instructs the model to omit a salutation line ('no salutation line')", () => {
    expect(SYSTEM_INSTRUCTION).toContain('no salutation line');
  });

  it('is a non-empty string', () => {
    expect(typeof SYSTEM_INSTRUCTION).toBe('string');
    expect(SYSTEM_INSTRUCTION.length).toBeGreaterThan(0);
  });
});
