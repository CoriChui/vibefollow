/**
 * Base class for all mcp-tools registry errors. Carries a stable `code` string
 * for executor-side switching without instanceof chains across module boundaries.
 */
export class RegistryError extends Error {
  constructor(
    public readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = this.constructor.name;
  }
}

export class DuplicateToolError extends RegistryError {
  constructor(toolName: string) {
    super('DUPLICATE_TOOL', `Tool "${toolName}" is already registered`);
  }
}

export class InvalidToolNameError extends RegistryError {
  constructor(toolName: string) {
    super(
      'INVALID_TOOL_NAME',
      `Tool name "${toolName}" is invalid. Names must match /^af_[a-z0-9_]+$/ ` +
        `(snake_case with af_ prefix).`,
    );
  }
}

export class InvalidToolSchemaError extends RegistryError {
  constructor(toolName: string) {
    super(
      'INVALID_TOOL_SCHEMA',
      `Tool "${toolName}" inputSchema must be a Zod schema (got missing or non-Zod value).`,
    );
  }
}

export class UnknownToolError extends RegistryError {
  constructor(toolName: string) {
    super('UNKNOWN_TOOL', `No tool registered with name "${toolName}".`);
  }
}

export class DuplicateResourceError extends RegistryError {
  constructor(uriPattern: string) {
    super('DUPLICATE_RESOURCE', `Resource template "${uriPattern}" is already registered`);
  }
}

export class InvalidResourceUriError extends RegistryError {
  constructor(uri: unknown) {
    super(
      'INVALID_RESOURCE_URI',
      `Resource URI must use scheme "af://" (got: ${JSON.stringify(uri)}).`,
    );
  }
}

export class DuplicatePromptError extends RegistryError {
  constructor(promptName: string) {
    super('DUPLICATE_PROMPT', `Prompt "${promptName}" is already registered`);
  }
}

export class UnknownPromptError extends RegistryError {
  constructor(promptName: string) {
    super('UNKNOWN_PROMPT', `No prompt registered with name "${promptName}".`);
  }
}

export class MissingPromptArgError extends RegistryError {
  constructor(
    promptName: string,
    public readonly missingArgs: readonly string[],
  ) {
    super(
      'MISSING_PROMPT_ARG',
      `Prompt "${promptName}" is missing required arguments: ${missingArgs.join(', ')}`,
    );
  }
}
