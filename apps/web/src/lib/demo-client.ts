// Client for the public /demo endpoints.
// These are intentionally unauthenticated — no Authorization header is sent.

import { parseWebEnv } from './env';

function getApiUrl(): string {
  try {
    return parseWebEnv(import.meta.env).VITE_API_URL;
  } catch {
    const raw = (import.meta.env as Record<string, string | undefined>).VITE_API_URL;
    return raw ?? '';
  }
}

// ---------------------------------------------------------------------------
// Public types
// ---------------------------------------------------------------------------

export interface DemoEvent {
  key: string;
  label: string;
  triggerRule: string;
}

export interface DemoProductContext {
  productName: string;
  oneLiner: string;
  audience: string;
  keyActions: string[];
  domain: string;
}

export interface DemoEmail {
  subject: string;
  bodyHtml: string;
  bodyText: string;
  ctaLabel: string;
  ctaUrl: string;
  reasoning?: string;
}

export interface DemoInsights {
  sendDay: { day: number; copy: string };
  estimate: { openRatePct: number; ctaRatePct: number; basis: string };
}

export type DemoStartResult =
  | {
      demoSessionId: string;
      needsDescription: false;
      productContext: DemoProductContext;
      events: DemoEvent[];
    }
  | { demoSessionId: string; needsDescription: true };

// ---------------------------------------------------------------------------
// startDemo
// ---------------------------------------------------------------------------

export interface StartDemoArgs {
  email?: string;
  name?: string;
  productUrl: string;
  utm?: Record<string, string>;
}

/**
 * Prospects type bare domains ("acme.com"). The API requires an absolute URL,
 * so prepend https:// when no http(s) scheme is present.
 */
export function ensureProtocol(url: string): string {
  const trimmed = url.trim();
  return /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
}

export async function startDemo(args: StartDemoArgs): Promise<DemoStartResult> {
  const payload: Record<string, unknown> = {
    productUrl: ensureProtocol(args.productUrl),
  };
  if (args.email) payload['email'] = args.email;
  if (args.name) payload['name'] = args.name;
  if (args.utm) payload['utm'] = args.utm;

  const res = await fetch(`${getApiUrl()}/demo/start`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });

  if (!res.ok) {
    const body = await safeJson(res);
    throw buildError(res.status, body);
  }

  const envelope = (await res.json()) as { data: DemoStartResult };
  return envelope.data;
}

// ---------------------------------------------------------------------------
// describeDemo
// ---------------------------------------------------------------------------

export interface DescribeDemoArgs {
  demoSessionId: string;
  productUrl: string;
  description: string;
}

export interface DescribeDemoResult {
  needsDescription: false;
  productContext: DemoProductContext;
  events: DemoEvent[];
}

export async function describeDemo(args: DescribeDemoArgs): Promise<DescribeDemoResult> {
  const res = await fetch(`${getApiUrl()}/demo/describe`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...args, productUrl: ensureProtocol(args.productUrl) }),
  });

  if (!res.ok) {
    const body = await safeJson(res);
    throw buildError(res.status, body);
  }

  const envelope = (await res.json()) as { data: DescribeDemoResult };
  return envelope.data;
}

// ---------------------------------------------------------------------------
// generateDemo (SSE)
// ---------------------------------------------------------------------------

export interface GenerateDemoArgs {
  demoSessionId: string;
  event: DemoEvent;
  productContext: DemoProductContext;
}

export interface GenerateDemoCallbacks {
  onEmail: (email: DemoEmail) => void;
  onInsights: (insights: DemoInsights) => void;
  onError: (message: string) => void;
  onDone: () => void;
}

/**
 * Opens an SSE stream to POST /demo/generate.
 * Parses `event: email`, `event: insights`, `event: done`, `event: error`
 * frames and dispatches to the corresponding callback.
 *
 * Returns an AbortController so callers can cancel the stream.
 */
export function generateDemo(
  args: GenerateDemoArgs,
  callbacks: GenerateDemoCallbacks,
): AbortController {
  const ac = new AbortController();

  void (async () => {
    let res: Response;
    try {
      res = await fetch(`${getApiUrl()}/demo/generate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(args),
        signal: ac.signal,
      });
    } catch (err) {
      if ((err as { name?: string }).name === 'AbortError') return;
      callbacks.onError('Could not connect to the demo service. Please try again.');
      return;
    }

    // Pre-stream HTTP error (401 / 429 / 502 etc.)
    if (!res.ok) {
      const body = await safeJson(res);
      const err = buildError(res.status, body);
      callbacks.onError(err.message);
      return;
    }

    if (!res.body) {
      callbacks.onError('No response body received.');
      return;
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder('utf-8');
    let buffer = '';

    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, '\n');

        let sepIdx: number;
        while ((sepIdx = buffer.indexOf('\n\n')) !== -1) {
          const rawEvent = buffer.slice(0, sepIdx);
          buffer = buffer.slice(sepIdx + 2);
          const parsed = parseSseFrame(rawEvent);
          if (!parsed) continue;

          if (parsed.event === 'email') {
            callbacks.onEmail(parsed.data as unknown as DemoEmail);
          } else if (parsed.event === 'insights') {
            callbacks.onInsights(parsed.data as unknown as DemoInsights);
          } else if (parsed.event === 'done') {
            callbacks.onDone();
            return;
          } else if (parsed.event === 'error') {
            const msg =
              typeof (parsed.data as { message?: string }).message === 'string'
                ? (parsed.data as { message: string }).message
                : 'An error occurred during email generation.';
            callbacks.onError(msg);
            return;
          }
        }
      }
    } catch (err) {
      if ((err as { name?: string }).name === 'AbortError') return;
      callbacks.onError('Demo stream was interrupted. Please try again.');
    }
  })();

  return ac;
}

// ---------------------------------------------------------------------------
// Internal helpers
// ---------------------------------------------------------------------------

interface SseFrame {
  event: string;
  data: Record<string, unknown>;
}

function parseSseFrame(raw: string): SseFrame | null {
  const lines = raw.split('\n');
  let eventName = 'message';
  const dataLines: string[] = [];

  for (const line of lines) {
    if (line.startsWith(':') || line.length === 0) continue;
    if (line.startsWith('event:')) {
      eventName = line.slice(6).trim();
    } else if (line.startsWith('data:')) {
      dataLines.push(line.slice(5).trim());
    }
  }

  if (dataLines.length === 0) return null;

  try {
    return { event: eventName, data: JSON.parse(dataLines.join('\n')) as Record<string, unknown> };
  } catch {
    return null;
  }
}

async function safeJson(res: Response): Promise<unknown> {
  try {
    return await res.json();
  } catch {
    return null;
  }
}

export class DemoApiError extends Error {
  constructor(
    message: string,
    public readonly status: number,
  ) {
    super(message);
    this.name = 'DemoApiError';
  }
}

function buildError(status: number, body: unknown): DemoApiError {
  const errBody = body as { errors?: Array<{ code: string; message: string }> } | null;
  if (errBody?.errors?.length) {
    return new DemoApiError(errBody.errors[0].message, status);
  }
  if (status === 401) return new DemoApiError('Unauthorized.', status);
  if (status === 429)
    return new DemoApiError('Too many requests. Please wait a moment and try again.', status);
  if (status === 502)
    return new DemoApiError(
      'Demo service is temporarily unavailable. Please try again shortly.',
      status,
    );
  return new DemoApiError(`Request failed (HTTP ${status}).`, status);
}
