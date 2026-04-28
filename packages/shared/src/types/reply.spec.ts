import { ReplyDto, ReplyState, ReplyTone } from './reply';

const validReply = {
  id: '00000000-0000-4000-8000-000000000001',
  projectId: '00000000-0000-4000-8000-000000000002',
  trackedUserId: '00000000-0000-4000-8000-000000000003',
  draftId: null,
  providerMessageId: null,
  inReplyTo: null,
  references: null,
  fromEmail: 'user@example.com',
  subject: 'Re: Welcome',
  bodyText: 'Thanks for reaching out!',
  bodyHtml: null,
  headersRaw: { 'X-Custom': 'value' },
  state: 'received' as const,
  tone: null,
  toneReasoning: null,
  analysedAt: null,
  receivedAt: '2024-01-01T00:00:00.000Z',
  createdAt: '2024-01-01T00:00:00.000Z',
  updatedAt: '2024-01-01T00:00:00.000Z',
};

describe('ReplyDto', () => {
  it('parses a valid ReplyDto', () => {
    const result = ReplyDto.parse(validReply);
    expect(result.id).toBe(validReply.id);
    expect(result.fromEmail).toBe('user@example.com');
    expect(result.state).toBe('received');
    expect(result.tone).toBeNull();
  });

  it('parses a reply with all optional fields set', () => {
    const result = ReplyDto.parse({
      ...validReply,
      draftId: '00000000-0000-4000-8000-000000000004',
      providerMessageId: 'msg-123',
      inReplyTo: '<original@example.com>',
      references: '<ref1@example.com> <ref2@example.com>',
      subject: 'Re: something',
      bodyHtml: '<p>Thanks</p>',
      tone: 'positive',
      toneReasoning: 'The reply is enthusiastic and appreciative.',
      analysedAt: '2024-01-01T01:00:00.000Z',
    });
    expect(result.draftId).toBe('00000000-0000-4000-8000-000000000004');
    expect(result.tone).toBe('positive');
    expect(result.toneReasoning).toBe('The reply is enthusiastic and appreciative.');
  });

  it('rejects an invalid state value', () => {
    expect(() => ReplyDto.parse({ ...validReply, state: 'unknown_state' })).toThrow();
  });

  it('rejects an invalid tone value', () => {
    expect(() => ReplyDto.parse({ ...validReply, tone: 'ambivalent' })).toThrow();
  });

  it('rejects a malformed id UUID', () => {
    expect(() => ReplyDto.parse({ ...validReply, id: 'not-a-uuid' })).toThrow();
  });

  it('rejects a malformed projectId UUID', () => {
    expect(() => ReplyDto.parse({ ...validReply, projectId: 'bad-uuid' })).toThrow();
  });

  it('rejects a malformed trackedUserId UUID', () => {
    expect(() => ReplyDto.parse({ ...validReply, trackedUserId: '12345' })).toThrow();
  });

  it('rejects a malformed draftId UUID when not null', () => {
    expect(() => ReplyDto.parse({ ...validReply, draftId: 'not-uuid' })).toThrow();
  });

  it('accepts all three tone values', () => {
    for (const tone of ['positive', 'neutral', 'negative'] as const) {
      const result = ReplyDto.parse({ ...validReply, tone });
      expect(result.tone).toBe(tone);
    }
  });

  it('accepts all three state values', () => {
    for (const state of ['received', 'analysed', 'failed'] as const) {
      const result = ReplyDto.parse({ ...validReply, state });
      expect(result.state).toBe(state);
    }
  });
});

describe('ReplyState', () => {
  it('accepts received, analysed, failed', () => {
    expect(ReplyState.parse('received')).toBe('received');
    expect(ReplyState.parse('analysed')).toBe('analysed');
    expect(ReplyState.parse('failed')).toBe('failed');
  });

  it('rejects unknown values', () => {
    expect(() => ReplyState.parse('pending')).toThrow();
  });
});

describe('ReplyTone', () => {
  it('accepts positive, neutral, negative', () => {
    expect(ReplyTone.parse('positive')).toBe('positive');
    expect(ReplyTone.parse('neutral')).toBe('neutral');
    expect(ReplyTone.parse('negative')).toBe('negative');
  });

  it('rejects unknown values', () => {
    expect(() => ReplyTone.parse('mixed')).toThrow();
  });
});
