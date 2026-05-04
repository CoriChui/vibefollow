import { DuplicatePromptError, MissingPromptArgError, UnknownPromptError } from './errors.js';

/** Single argument descriptor for a prompt. */
export interface PromptArgument {
  name: string;
  description: string;
  required: boolean;
}

/** MCP wire-format message — matches the prompts/get response shape. */
export interface PromptMessage {
  role: 'user' | 'assistant';
  content: string;
}

/**
 * A registered prompt template. The `render` function is user-supplied and
 * receives ALL provided args (after required-arg validation) — it must return
 * the message list to send to the LLM.
 */
export interface PromptDefinition {
  name: string;
  description: string;
  arguments: readonly PromptArgument[];
  render: (args: Record<string, string>) => readonly PromptMessage[];
}

export class PromptRegistry {
  private readonly prompts = new Map<string, PromptDefinition>();

  /**
   * Register a prompt. Throws on:
   *   - empty `name` (plain Error — malformed input rather than a duplicate)
   *   - duplicate `name` (DuplicatePromptError, code `DUPLICATE_PROMPT`)
   */
  register(prompt: PromptDefinition): void {
    if (typeof prompt.name !== 'string' || prompt.name.length === 0) {
      throw new Error('PromptDefinition.name must be a non-empty string');
    }
    if (this.prompts.has(prompt.name)) {
      throw new DuplicatePromptError(prompt.name);
    }
    this.prompts.set(prompt.name, prompt);
  }

  get(name: string): PromptDefinition | undefined {
    return this.prompts.get(name);
  }

  /** Frozen snapshot of registered prompts. */
  list(): readonly PromptDefinition[] {
    return Object.freeze([...this.prompts.values()]);
  }

  /**
   * Look up a prompt, validate that all `required` arguments are present in
   * `args`, then call its render function. Throws:
   *   - UnknownPromptError if name not registered.
   *   - MissingPromptArgError listing the missing required args.
   */
  render(name: string, args: Record<string, string>): readonly PromptMessage[] {
    const prompt = this.prompts.get(name);
    if (!prompt) {
      throw new UnknownPromptError(name);
    }
    const missing = prompt.arguments
      .filter((arg) => arg.required && !(arg.name in args))
      .map((arg) => arg.name);
    if (missing.length > 0) {
      throw new MissingPromptArgError(name, missing);
    }
    return prompt.render(args);
  }
}
