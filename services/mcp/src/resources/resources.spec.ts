/**
 * resources.spec.ts
 *
 * Tests that:
 * 1. All 6 af:// resource URI patterns are present in the resources array
 * 2. Each pattern is a valid af:// URI (parseAfUri does not throw)
 * 3. matchTemplate correctly round-trips concrete URIs against each pattern
 * 4. Non-af:// schemes are rejected by parseAfUri
 */

import { parseAfUri, matchTemplate } from '@ai-revenue-manager/mcp-tools';
import { resources } from './index.js';

describe('resources index', () => {
  it('exports exactly 6 resource descriptors', () => {
    expect(resources).toHaveLength(6);
  });

  it('every uriPattern starts with af://', () => {
    for (const r of resources) {
      expect(r.uriPattern).toMatch(/^af:\/\//);
    }
  });

  it('every uriPattern is parseable by parseAfUri', () => {
    for (const r of resources) {
      // Replace {param} placeholders with concrete values for the parser
      const concrete = r.uriPattern.replace(/\{[^}]+\}/g, 'test-id');
      expect(() => parseAfUri(concrete)).not.toThrow();
    }
  });

  it('has expected uriPattern values', () => {
    const patterns = resources.map((r) => r.uriPattern);
    expect(patterns).toContain('af://projects');
    expect(patterns).toContain('af://project/{id}');
    expect(patterns).toContain('af://project/{id}/drafts');
    expect(patterns).toContain('af://draft/{id}');
    expect(patterns).toContain('af://user/{id}/profile');
    expect(patterns).toContain('af://project/{id}/metrics/weekly');
  });

  describe('matchTemplate round-trip per pattern', () => {
    it('af://projects — static pattern matches itself', () => {
      const params = matchTemplate('af://projects', 'af://projects');
      expect(params).toEqual({});
    });

    it('af://project/{id} — extracts id', () => {
      const params = matchTemplate('af://project/{id}', 'af://project/proj-uuid-123');
      expect(params).toEqual({ id: 'proj-uuid-123' });
    });

    it('af://project/{id}/drafts — extracts id', () => {
      const params = matchTemplate('af://project/{id}/drafts', 'af://project/proj-uuid-123/drafts');
      expect(params).toEqual({ id: 'proj-uuid-123' });
    });

    it('af://draft/{id} — extracts id', () => {
      const params = matchTemplate('af://draft/{id}', 'af://draft/draft-uuid-456');
      expect(params).toEqual({ id: 'draft-uuid-456' });
    });

    it('af://user/{id}/profile — extracts id', () => {
      const params = matchTemplate('af://user/{id}/profile', 'af://user/user-uuid-789/profile');
      expect(params).toEqual({ id: 'user-uuid-789' });
    });

    it('af://project/{id}/metrics/weekly — extracts id', () => {
      const params = matchTemplate(
        'af://project/{id}/metrics/weekly',
        'af://project/proj-uuid-123/metrics/weekly',
      );
      expect(params).toEqual({ id: 'proj-uuid-123' });
    });
  });

  describe('invalid scheme rejection', () => {
    it.each(['https://example.com', 'mcp://server', '', 'af:/missing-slash'])(
      'parseAfUri rejects %p',
      (uri) => {
        expect(() => parseAfUri(uri)).toThrow();
      },
    );
  });

  describe('matchTemplate mismatch cases', () => {
    it('returns null for segment-count mismatch', () => {
      expect(matchTemplate('af://project/{id}', 'af://project/id/extra')).toBeNull();
    });

    it('returns null for wrong literal segment', () => {
      expect(matchTemplate('af://project/{id}/drafts', 'af://project/id/users')).toBeNull();
    });
  });
});
