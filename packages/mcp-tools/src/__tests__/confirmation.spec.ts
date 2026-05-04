import {
  type ConfirmationStore,
  type ConfirmationToken,
  type PendingAction,
  NoopConfirmationStore,
} from '../confirmation.js';

const samplePendingAction = (): PendingAction => ({
  toolName: 'af_pause_user',
  args: { userId: 'u1' },
  founderId: 'f1',
  projectId: 'p1',
  createdAt: new Date(),
  expiresAt: new Date(Date.now() + 60_000),
});

describe('ConfirmationStore interface', () => {
  it('accepts an object literal that satisfies the contract (compile-check)', () => {
    // The mere fact that this object literal type-checks proves the interface
    // is implementable. The runtime body just confirms shape.
    const store: ConfirmationStore = {
      create: () => Promise.resolve('tok.hmac' as ConfirmationToken),
      consume: () => Promise.resolve(null),
      revoke: () => Promise.resolve(),
    };
    expect(typeof store.create).toBe('function');
    expect(typeof store.consume).toBe('function');
    expect(typeof store.revoke).toBe('function');
  });

  it('rejects assigning a plain string to ConfirmationToken without a cast (compile-check via @ts-expect-error)', () => {
    // Type-level assertion: this line MUST fail to type-check. If it ever
    // type-checks (e.g. ConfirmationToken loses its brand), the suppression
    // below becomes unused and tsc reports an error → test build breaks.
    // @ts-expect-error plain string is not assignable to branded ConfirmationToken
    const _bad: ConfirmationToken = 'plain-string';
    void _bad;
    expect(true).toBe(true);
  });
});

describe('PendingAction shape', () => {
  it('has the documented keys', () => {
    const action = samplePendingAction();
    const keys = Object.keys(action).sort();
    expect(keys).toEqual(
      ['args', 'createdAt', 'expiresAt', 'founderId', 'projectId', 'toolName'].sort(),
    );
  });
});

describe('NoopConfirmationStore', () => {
  it('create() rejects with the documented "not implemented" message', async () => {
    const store = new NoopConfirmationStore();
    await expect(store.create(samplePendingAction())).rejects.toThrow(
      /ConfirmationStore not implemented/i,
    );
  });

  it('consume() rejects with the documented message', async () => {
    const store = new NoopConfirmationStore();
    await expect(store.consume('tok.hmac')).rejects.toThrow(/ConfirmationStore not implemented/i);
  });

  it('revoke() rejects with the documented message', async () => {
    const store = new NoopConfirmationStore();
    await expect(store.revoke('tok.hmac')).rejects.toThrow(/ConfirmationStore not implemented/i);
  });
});
