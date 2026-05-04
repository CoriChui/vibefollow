import { Pool } from 'undici';
import type { Dispatcher } from 'undici';
import type { ResourceContents } from '@ai-revenue-manager/mcp-tools';

export class LoopbackHttpError extends Error {
  constructor(
    public readonly statusCode: number,
    public readonly body: string,
    public readonly retryAfter?: string,
  ) {
    super(`HTTP ${statusCode}: ${body.slice(0, 200)}`);
    this.name = 'LoopbackHttpError';
  }
}

export class LoopbackHttpClient {
  private readonly pool: Pool;
  private readonly apiKey: string;
  private readonly basePath: string;

  constructor(opts: { apiKey: string; baseUrl: string }) {
    this.apiKey = opts.apiKey;
    const url = new URL(opts.baseUrl);
    this.basePath = url.pathname.replace(/\/$/, '');
    this.pool = new Pool(url.origin);
  }

  async invokeTool(name: string, args: unknown): Promise<unknown> {
    return this.request('POST', `${this.basePath}/internal/mcp/tools/${name}`, { args });
  }

  async readResource(uri: string): Promise<ResourceContents> {
    const response = await this.request<{ data: ResourceContents }>(
      'POST',
      `${this.basePath}/internal/mcp/resources/read`,
      { uri },
    );
    return response.data;
  }

  private async request<T>(method: Dispatcher.HttpMethod, path: string, body: unknown): Promise<T> {
    const res = await this.pool.request({
      path,
      method,
      headers: {
        authorization: `Bearer ${this.apiKey}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify(body),
    });
    const text = await res.body.text();
    if (res.statusCode >= 400) {
      const retryAfter = res.headers['retry-after'];
      throw new LoopbackHttpError(
        res.statusCode,
        text,
        typeof retryAfter === 'string' ? retryAfter : undefined,
      );
    }
    return JSON.parse(text) as T;
  }

  /** Gracefully closes the connection pool. */
  async close(): Promise<void> {
    await this.pool.close();
  }
}
