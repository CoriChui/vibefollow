/**
 * doNotSendGate unit tests.
 * TZ=UTC enforced by jest.setup.cjs.
 */

import { DateTime } from 'luxon';
import { doNotSendGate, TrackedUserSnapshot, SettingSnapshot } from './do-not-send.gate.js';
import { parseEnv } from '@ai-revenue-manager/shared';

// Mock parseEnv so tests don't require a real environment.
jest.mock('@ai-revenue-manager/shared', () => ({
  parseEnv: jest.fn().mockReturnValue({ AI_ENGINE_MIN_RECENT_INACTIVE_HOURS: 4 }),
}));

const FIXED_NOW = new Date('2024-06-10T12:00:00.000Z');

const BASE_USER: TrackedUserSnapshot = {
  id: 'user-1',
  lifecycleStage: 'onboarding',
  traits: {},
  lastEventAt: new Date('2024-06-10T06:00:00.000Z'), // 6h ago — passes rule 4
  manuallyDisabled: false,
  negativelyRepliedAt: null,
};

const BASE_SETTINGS: SettingSnapshot = {
  frequencyPreset: 'balanced',
};

const fakePrisma = {} as never;

describe('doNotSendGate', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(FIXED_NOW);
    jest.clearAllMocks();
  });

  afterEach(() => jest.useRealTimers());

  it('passes for a user meeting all 5 conditions', async () => {
    const result = await doNotSendGate(BASE_USER, BASE_SETTINGS, fakePrisma);

    expect(result).toEqual({ pass: true });
  });

  it('Rule 1: fails when user is converted', async () => {
    const user: TrackedUserSnapshot = { ...BASE_USER, lifecycleStage: 'converted' };

    const result = await doNotSendGate(user, BASE_SETTINGS, fakePrisma);

    expect(result).toEqual({ pass: false, reason: 'user_converted' });
  });

  it('Rule 2: fails when user is unsubscribed', async () => {
    const user: TrackedUserSnapshot = { ...BASE_USER, lifecycleStage: 'unsubscribed' };

    const result = await doNotSendGate(user, BASE_SETTINGS, fakePrisma);

    expect(result).toEqual({ pass: false, reason: 'user_unsubscribed' });
  });

  it('Rule 3: fails when traits.last_reply_sentiment === "negative" (backward-compat)', async () => {
    const user: TrackedUserSnapshot = {
      ...BASE_USER,
      traits: { last_reply_sentiment: 'negative' },
      negativelyRepliedAt: null,
    };

    const result = await doNotSendGate(user, BASE_SETTINGS, fakePrisma);

    expect(result).toEqual({ pass: false, reason: 'negative_reply' });
  });

  it('Rule 3: fails when negativelyRepliedAt is set (primary signal)', async () => {
    const user: TrackedUserSnapshot = {
      ...BASE_USER,
      traits: {},
      negativelyRepliedAt: new Date('2024-06-10T11:00:00.000Z'),
    };

    const result = await doNotSendGate(user, BASE_SETTINGS, fakePrisma);

    expect(result).toEqual({ pass: false, reason: 'negative_reply' });
  });

  it('Rule 3: passes when negativelyRepliedAt is null and no legacy trait', async () => {
    const user: TrackedUserSnapshot = {
      ...BASE_USER,
      traits: {},
      negativelyRepliedAt: null,
    };

    const result = await doNotSendGate(user, BASE_SETTINGS, fakePrisma);

    expect(result).toEqual({ pass: true });
  });

  it('Rule 4: fails when last_event_at is within the minimum inactive hours (< 4h ago)', async () => {
    // last_event_at = 2h ago — too recent
    const user: TrackedUserSnapshot = {
      ...BASE_USER,
      lastEventAt: DateTime.fromJSDate(FIXED_NOW).minus({ hours: 2 }).toJSDate(),
    };

    const result = await doNotSendGate(user, BASE_SETTINGS, fakePrisma);

    expect(result).toEqual({ pass: false, reason: 'user_recently_active' });
  });

  it('Rule 5: fails when manuallyDisabled === true', async () => {
    const user: TrackedUserSnapshot = { ...BASE_USER, manuallyDisabled: true };

    const result = await doNotSendGate(user, BASE_SETTINGS, fakePrisma);

    expect(result).toEqual({ pass: false, reason: 'manually_disabled' });
  });

  it('fail-closed: returns {pass: false, reason: gate_error} when an exception occurs', async () => {
    // Force the mocked parseEnv to throw so the gate's catch block triggers.
    jest.mocked(parseEnv).mockImplementationOnce(() => {
      throw new Error('env parse failed');
    });

    const result = await doNotSendGate(BASE_USER, BASE_SETTINGS, fakePrisma);

    expect(result).toEqual({ pass: false, reason: 'gate_error' });
  });

  it('passes when lastEventAt is null (user never fired an event)', async () => {
    const user: TrackedUserSnapshot = { ...BASE_USER, lastEventAt: null };

    const result = await doNotSendGate(user, BASE_SETTINGS, fakePrisma);

    expect(result).toEqual({ pass: true });
  });
});
