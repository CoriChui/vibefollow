import { PromptRegistry, type PromptDefinition, type PromptMessage } from '../prompt-registry.js';
import { DuplicatePromptError, MissingPromptArgError, UnknownPromptError } from '../errors.js';

const stubPrompt = (overrides: Partial<PromptDefinition> = {}): PromptDefinition => ({
  name: 'greet',
  description: 'Say hello to someone by name.',
  arguments: [
    { name: 'name', description: 'Recipient', required: true },
    { name: 'tone', description: 'formal | casual', required: false },
  ],
  render: (args): readonly PromptMessage[] => [
    { role: 'user', content: `Greet ${args.name}${args.tone ? ` (${args.tone})` : ''}.` },
  ],
  ...overrides,
});

describe('PromptRegistry', () => {
  describe('register', () => {
    it('registers a prompt retrievable via get + list', () => {
      const r = new PromptRegistry();
      const p = stubPrompt();
      r.register(p);
      expect(r.get('greet')).toBe(p);
      expect(r.list()).toHaveLength(1);
      expect(r.list()[0]).toBe(p);
    });

    it('rejects duplicate name with DuplicatePromptError (code DUPLICATE_PROMPT)', () => {
      const r = new PromptRegistry();
      r.register(stubPrompt());
      try {
        r.register(stubPrompt());
        throw new Error('expected throw');
      } catch (e) {
        expect(e).toBeInstanceOf(DuplicatePromptError);
        expect((e as DuplicatePromptError).code).toBe('DUPLICATE_PROMPT');
      }
    });

    it('rejects empty name', () => {
      const r = new PromptRegistry();
      expect(() => r.register(stubPrompt({ name: '' }))).toThrow();
    });
  });

  describe('render', () => {
    it('interpolates via the user-provided render fn', () => {
      const r = new PromptRegistry();
      r.register(stubPrompt());
      const messages = r.render('greet', { name: 'Alice' });
      expect(messages).toEqual([{ role: 'user', content: 'Greet Alice.' }]);
    });

    it('throws UnknownPromptError on unregistered name', () => {
      const r = new PromptRegistry();
      try {
        r.render('missing', {});
        throw new Error('expected throw');
      } catch (e) {
        expect(e).toBeInstanceOf(UnknownPromptError);
        expect((e as UnknownPromptError).code).toBe('UNKNOWN_PROMPT');
      }
    });

    it('throws MissingPromptArgError naming the missing required arg', () => {
      const r = new PromptRegistry();
      r.register(stubPrompt());
      try {
        r.render('greet', {});
        throw new Error('expected throw');
      } catch (e) {
        expect(e).toBeInstanceOf(MissingPromptArgError);
        expect((e as MissingPromptArgError).code).toBe('MISSING_PROMPT_ARG');
        expect((e as MissingPromptArgError).missingArgs).toEqual(['name']);
      }
    });

    it('does NOT validate optional args (omits silently)', () => {
      const r = new PromptRegistry();
      r.register(stubPrompt());
      // 'tone' is optional — passing only 'name' should succeed
      const messages = r.render('greet', { name: 'Bob' });
      expect(messages[0].content).toBe('Greet Bob.');
    });
  });

  describe('list', () => {
    it('returns a frozen snapshot', () => {
      const r = new PromptRegistry();
      r.register(stubPrompt());
      expect(Object.isFrozen(r.list())).toBe(true);
    });
  });
});
