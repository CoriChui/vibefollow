import {
  parseAfUri,
  matchTemplate,
  ResourceRegistry,
  type ResourceTemplate,
  type ResourceContents,
} from '../resource-registry.js';
import { DuplicateResourceError, InvalidResourceUriError } from '../errors.js';
import type { ToolHandlerCtx } from '../types.js';

const ctx: ToolHandlerCtx = {
  projectId: 'p1',
  founderId: 'f1',
  executorKind: 'in-process',
};

const stubTemplate = (uriPattern: string): ResourceTemplate => ({
  uriPattern,
  name: 'stub',
  description: 'stub resource',
  handler: () =>
    Promise.resolve<ResourceContents>({
      uri: uriPattern,
      mimeType: 'text/plain',
      text: '',
    }),
});

describe('parseAfUri', () => {
  it('accepts af://project/abc-123/users → 3 segments', () => {
    const parsed = parseAfUri('af://project/abc-123/users');
    expect(parsed.scheme).toBe('af');
    expect(parsed.segments).toEqual(['project', 'abc-123', 'users']);
  });

  it('returns empty segments for bare af://', () => {
    const parsed = parseAfUri('af://');
    expect(parsed.segments).toEqual([]);
  });

  it.each(['https://example.com', 'mcp://server', '', 'af:/missing-slash/x'])(
    'rejects %p with InvalidResourceUriError code INVALID_RESOURCE_URI',
    (uri) => {
      try {
        parseAfUri(uri);
        throw new Error('expected throw');
      } catch (e) {
        expect(e).toBeInstanceOf(InvalidResourceUriError);
        expect((e as InvalidResourceUriError).code).toBe('INVALID_RESOURCE_URI');
      }
    },
  );
});

describe('matchTemplate', () => {
  it('extracts a single param from af://project/{projectId}/users', () => {
    const params = matchTemplate('af://project/{projectId}/users', 'af://project/abc/users');
    expect(params).toEqual({ projectId: 'abc' });
  });

  it('extracts multiple params', () => {
    const params = matchTemplate(
      'af://project/{projectId}/draft/{draftId}',
      'af://project/p1/draft/d1',
    );
    expect(params).toEqual({ projectId: 'p1', draftId: 'd1' });
  });

  it('returns null on segment-count mismatch', () => {
    const params = matchTemplate('af://project/{projectId}/users', 'af://project/abc');
    expect(params).toBeNull();
  });

  it('returns null on literal-segment mismatch', () => {
    const params = matchTemplate('af://project/{projectId}/users', 'af://project/abc/drafts');
    expect(params).toBeNull();
  });

  it('URI-decodes param values (%20 → space)', () => {
    const params = matchTemplate('af://project/{name}', 'af://project/hello%20world');
    expect(params).toEqual({ name: 'hello world' });
  });

  it('returns null when scheme is non-af on either side', () => {
    expect(matchTemplate('https://x/{a}', 'af://x/1')).toBeNull();
    expect(matchTemplate('af://x/{a}', 'https://x/1')).toBeNull();
  });
});

describe('ResourceRegistry', () => {
  it('registers a template retrievable via match() and list()', () => {
    const r = new ResourceRegistry();
    const t = stubTemplate('af://project/{projectId}/users');
    r.register(t);
    const result = r.match('af://project/p1/users');
    expect(result?.template).toBe(t);
    expect(result?.params).toEqual({ projectId: 'p1' });
    expect(r.list()).toHaveLength(1);
  });

  it('rejects duplicate uriPattern with DuplicateResourceError', () => {
    const r = new ResourceRegistry();
    r.register(stubTemplate('af://x'));
    try {
      r.register(stubTemplate('af://x'));
      throw new Error('expected throw');
    } catch (e) {
      expect(e).toBeInstanceOf(DuplicateResourceError);
      expect((e as DuplicateResourceError).code).toBe('DUPLICATE_RESOURCE');
    }
  });

  it('rejects non-af:// uriPattern with InvalidResourceUriError', () => {
    const r = new ResourceRegistry();
    expect(() => r.register(stubTemplate('https://x'))).toThrow(InvalidResourceUriError);
  });

  it('match() returns null when no template matches', () => {
    const r = new ResourceRegistry();
    r.register(stubTemplate('af://project/{projectId}/users'));
    expect(r.match('af://project/p1/drafts')).toBeNull();
  });

  it('match() returns the first matching template', () => {
    const r = new ResourceRegistry();
    const t1 = stubTemplate('af://project/{projectId}/users');
    const t2 = stubTemplate('af://project/{projectId}/{thing}');
    r.register(t1);
    r.register(t2);
    const result = r.match('af://project/p1/users');
    expect(result?.template).toBe(t1);
  });

  it('list() returns a frozen snapshot', () => {
    const r = new ResourceRegistry();
    r.register(stubTemplate('af://x'));
    expect(Object.isFrozen(r.list())).toBe(true);
  });

  it('handlers receive params and ctx', async () => {
    const r = new ResourceRegistry();
    const calls: Array<[Record<string, string>, ToolHandlerCtx]> = [];
    const t: ResourceTemplate = {
      uriPattern: 'af://project/{projectId}',
      name: 'p',
      description: '',
      handler: (p, c) => {
        calls.push([p, c]);
        return Promise.resolve<ResourceContents>({
          uri: 'af://project/p1',
          mimeType: 'text/plain',
          text: '',
        });
      },
    };
    r.register(t);
    const m = r.match('af://project/p1');
    await m!.template.handler(m!.params, ctx);
    expect(calls).toEqual([[{ projectId: 'p1' }, ctx]]);
  });
});
