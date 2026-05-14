import { composeSystemInstructionWithVoice } from './voice-instructions.js';

const BASE = 'You are a Revenue Manager assistant.\n\nRules:\n- Body ≤150 words.';

describe('composeSystemInstructionWithVoice', () => {
  it('returns the base instruction unchanged when voiceInstructions is null', () => {
    expect(composeSystemInstructionWithVoice(BASE, null)).toBe(BASE);
  });

  it('returns the base instruction unchanged when voiceInstructions is undefined', () => {
    expect(composeSystemInstructionWithVoice(BASE, undefined)).toBe(BASE);
  });

  it('returns the base instruction unchanged when voiceInstructions is empty string', () => {
    expect(composeSystemInstructionWithVoice(BASE, '')).toBe(BASE);
  });

  it('returns the base instruction unchanged when voiceInstructions is whitespace-only', () => {
    expect(composeSystemInstructionWithVoice(BASE, '   \n\t  ')).toBe(BASE);
  });

  it('appends a Voice & tone section when voiceInstructions is set', () => {
    const out = composeSystemInstructionWithVoice(BASE, 'Casual, lowercase, no exclamation marks.');
    expect(out).toBe(
      `${BASE}\n\n## Voice & tone instructions from the founder\n\nCasual, lowercase, no exclamation marks.`,
    );
  });

  it('trims leading and trailing whitespace from voiceInstructions before splicing', () => {
    const out = composeSystemInstructionWithVoice(BASE, '\n\n  Sign off as Kostya.  \n  ');
    expect(out).toBe(
      `${BASE}\n\n## Voice & tone instructions from the founder\n\nSign off as Kostya.`,
    );
  });

  it('is deterministic — identical input yields byte-identical output (cache contract)', () => {
    const a = composeSystemInstructionWithVoice(BASE, 'Write like a tired but kind founder.');
    const b = composeSystemInstructionWithVoice(BASE, 'Write like a tired but kind founder.');
    expect(a).toBe(b);
  });
});
