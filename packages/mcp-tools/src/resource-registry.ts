import type { ToolHandlerCtx } from './types.js';
import { DuplicateResourceError, InvalidResourceUriError } from './errors.js';

const AF_SCHEME_PREFIX = 'af://';

/**
 * Parse an `af://` URI into its segments. Throws InvalidResourceUriError if
 * the scheme is anything other than `af://`. Segments are returned raw
 * (NOT URI-decoded — pattern matching decodes after extraction).
 */
export function parseAfUri(uri: string): { scheme: 'af'; segments: string[] } {
  if (typeof uri !== 'string' || !uri.startsWith(AF_SCHEME_PREFIX)) {
    throw new InvalidResourceUriError(uri);
  }
  const path = uri.slice(AF_SCHEME_PREFIX.length);
  // Empty path is allowed (`af://` → []), but the path itself must not contain
  // additional schemes; we do not validate that further — the registry decides
  // what segment shapes are meaningful.
  const segments = path.length === 0 ? [] : path.split('/');
  return { scheme: 'af', segments };
}

/**
 * Match a route-style template against a concrete URI.
 * Pattern uses `{paramName}` placeholders, e.g. `af://project/{projectId}/users`.
 * Returns extracted params (URI-decoded values) on match, null on:
 *   - segment-count mismatch
 *   - literal segment mismatch
 *   - non-`af://` scheme on either side
 */
export function matchTemplate(pattern: string, uri: string): Record<string, string> | null {
  let patternParsed: { scheme: 'af'; segments: string[] };
  let uriParsed: { scheme: 'af'; segments: string[] };
  try {
    patternParsed = parseAfUri(pattern);
    uriParsed = parseAfUri(uri);
  } catch {
    return null;
  }
  if (patternParsed.segments.length !== uriParsed.segments.length) {
    return null;
  }
  const params: Record<string, string> = {};
  for (let i = 0; i < patternParsed.segments.length; i++) {
    const p = patternParsed.segments[i];
    const u = uriParsed.segments[i];
    const paramMatch = /^\{([a-zA-Z_][a-zA-Z0-9_]*)\}$/.exec(p);
    if (paramMatch) {
      params[paramMatch[1]] = decodeURIComponent(u);
    } else if (p !== u) {
      return null;
    }
  }
  return params;
}

/**
 * Resource template descriptor — what an executor exposes via `resources/list`
 * and serves via `resources/read`.
 */
export interface ResourceTemplate {
  /** af:// URI pattern with `{paramName}` placeholders. */
  uriPattern: string;
  /** Human-readable name for the LLM/UI. */
  name: string;
  /** One-line description of what the resource returns. */
  description: string;
  /** Optional MIME type hint (e.g. 'application/json'). */
  mimeType?: string;
  /** Handler invoked when the URI is requested. */
  handler: (params: Record<string, string>, ctx: ToolHandlerCtx) => Promise<ResourceContents>;
}

/** MCP-compatible resource contents shape. */
export interface ResourceContents {
  uri: string;
  mimeType: string;
  text: string;
}

export class ResourceRegistry {
  private readonly templates = new Map<string, ResourceTemplate>();

  /**
   * Register a resource template. Throws on:
   *   - non-`af://` uriPattern (InvalidResourceUriError)
   *   - duplicate uriPattern (DuplicateResourceError)
   */
  register(template: ResourceTemplate): void {
    if (
      typeof template.uriPattern !== 'string' ||
      !template.uriPattern.startsWith(AF_SCHEME_PREFIX)
    ) {
      throw new InvalidResourceUriError(template.uriPattern);
    }
    if (this.templates.has(template.uriPattern)) {
      throw new DuplicateResourceError(template.uriPattern);
    }
    this.templates.set(template.uriPattern, template);
  }

  /**
   * Find the first registered template that matches `uri` and return it
   * along with the extracted params. Returns null if no template matches.
   */
  match(uri: string): { template: ResourceTemplate; params: Record<string, string> } | null {
    for (const template of this.templates.values()) {
      const params = matchTemplate(template.uriPattern, uri);
      if (params != null) {
        return { template, params };
      }
    }
    return null;
  }

  /** Frozen snapshot of registered templates. */
  list(): readonly ResourceTemplate[] {
    return Object.freeze([...this.templates.values()]);
  }
}
