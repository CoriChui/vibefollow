import {
  KnowledgeSourceStatus,
  KnowledgeSourceType,
  KnowledgeChunkDto,
  KnowledgeSourceDto,
  RagQueryResultDto,
} from './knowledge-base';

describe('KnowledgeSourceStatus', () => {
  it('accepts all valid status literals', () => {
    const statuses = ['auto_imported', 'client_added', 'stale'] as const;
    for (const s of statuses) {
      expect(KnowledgeSourceStatus.parse(s)).toBe(s);
    }
  });

  it('rejects an unknown status', () => {
    expect(() => KnowledgeSourceStatus.parse('archived')).toThrow();
  });
});

describe('KnowledgeSourceType', () => {
  it('accepts all valid type literals', () => {
    const types = ['url', 'file', 'text'] as const;
    for (const t of types) {
      expect(KnowledgeSourceType.parse(t)).toBe(t);
    }
  });

  it('rejects an unknown type', () => {
    expect(() => KnowledgeSourceType.parse('rss')).toThrow();
  });
});

describe('KnowledgeChunkDto', () => {
  const validChunk: KnowledgeChunkDto = {
    id: '00000000-0000-0000-0000-000000000001',
    sourceId: '00000000-0000-0000-0000-000000000002',
    content: 'Some chunk content',
    tokenCount: 42,
  };

  it('round-trips a valid chunk', () => {
    const result = KnowledgeChunkDto.parse(validChunk);
    expect(result).toEqual(validChunk);
  });

  // Compile-time assignability check
  it('satisfies KnowledgeChunkDto type (compile-check)', () => {
    const check = {
      id: '00000000-0000-0000-0000-000000000003',
      sourceId: '00000000-0000-0000-0000-000000000004',
      content: 'Another chunk',
      tokenCount: 10,
    } satisfies KnowledgeChunkDto;
    expect(check.tokenCount).toBe(10);
  });

  it('rejects invalid UUID for id', () => {
    expect(() => KnowledgeChunkDto.parse({ ...validChunk, id: 'not-a-uuid' })).toThrow();
  });
});

describe('KnowledgeSourceDto', () => {
  const validSource: KnowledgeSourceDto = {
    id: '00000000-0000-0000-0000-000000000010',
    type: 'url',
    status: 'auto_imported',
    url: 'https://example.com/docs',
    createdAt: '2024-01-01T00:00:00Z',
    updatedAt: '2024-01-02T00:00:00Z',
  };

  it('round-trips a valid source', () => {
    const result = KnowledgeSourceDto.parse(validSource);
    expect(result).toEqual(validSource);
  });

  it('accepts source without optional url and title', () => {
    const { url: _url, ...rest } = validSource;
    const result = KnowledgeSourceDto.parse({ ...rest, type: 'text' });
    expect(result.url).toBeUndefined();
    expect(result.title).toBeUndefined();
  });

  // Compile-time assignability check
  it('satisfies KnowledgeSourceDto type (compile-check)', () => {
    const check = {
      id: '00000000-0000-0000-0000-000000000011',
      type: 'file' as const,
      status: 'client_added' as const,
      createdAt: '2024-01-01T00:00:00Z',
      updatedAt: '2024-01-01T00:00:00Z',
    } satisfies KnowledgeSourceDto;
    expect(check.type).toBe('file');
  });
});

describe('RagQueryResultDto', () => {
  const validResult: RagQueryResultDto = {
    chunkId: '00000000-0000-0000-0000-000000000020',
    sourceId: '00000000-0000-0000-0000-000000000021',
    content: 'Relevant knowledge chunk',
    score: 0.92,
  };

  it('round-trips a valid RAG result', () => {
    const result = RagQueryResultDto.parse(validResult);
    expect(result).toEqual(validResult);
  });

  // Compile-time assignability check
  it('satisfies RagQueryResultDto type (compile-check)', () => {
    const check = {
      chunkId: '00000000-0000-0000-0000-000000000022',
      sourceId: '00000000-0000-0000-0000-000000000023',
      content: 'Some content',
      score: 0.75,
    } satisfies RagQueryResultDto;
    expect(check.score).toBe(0.75);
  });

  it('rejects missing content', () => {
    const { content: _content, ...rest } = validResult;
    expect(() => RagQueryResultDto.parse(rest)).toThrow(/content/);
  });
});
