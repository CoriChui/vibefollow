/**
 * MCP resource template descriptors.
 *
 * These 6 templates mirror the McpResourcesRegistry registered in
 * services/api/src/modules/mcp-loopback/mcp-resources.registry.ts.
 * Handlers are never invoked here — the MCP bootstrap dispatches reads
 * via LoopbackHttpClient.readResource(uri).
 */

export interface McpResourceDescriptor {
  /** af:// URI pattern with {paramName} placeholders. */
  uriPattern: string;
  /** Human-readable name. */
  name: string;
  /** One-line description shown to the LLM. */
  description: string;
  /** Optional MIME type hint. */
  mimeType?: string;
}

export const resources: readonly McpResourceDescriptor[] = [
  {
    uriPattern: 'af://projects',
    name: 'Projects',
    description: 'Returns the single project associated with this MCP key.',
    mimeType: 'application/json',
  },
  {
    uriPattern: 'af://project/{id}',
    name: 'Project detail',
    description: 'Returns full detail for a project.',
    mimeType: 'application/json',
  },
  {
    uriPattern: 'af://project/{id}/drafts',
    name: 'Project drafts',
    description: 'Returns pending and recent drafts for a project.',
    mimeType: 'application/json',
  },
  {
    uriPattern: 'af://draft/{id}',
    name: 'Draft detail',
    description: 'Returns full detail for a single draft.',
    mimeType: 'application/json',
  },
  {
    uriPattern: 'af://user/{id}/profile',
    name: 'User profile',
    description: 'Returns a tracked user profile (email masked unless users:read:pii scope).',
    mimeType: 'application/json',
  },
  {
    uriPattern: 'af://project/{id}/metrics/weekly',
    name: 'Weekly metrics',
    description: 'Returns last 7 days of email, draft, and reply metrics.',
    mimeType: 'application/json',
  },
] as const;
