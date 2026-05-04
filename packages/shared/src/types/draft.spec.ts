import { TriggerRule, FrequencyPreset, DraftStatus, DeadlineHoursSchema } from './draft';

describe('TriggerRule', () => {
  const expectedValues = [
    'welcome',
    'onboarding_stall',
    'activation_nudge',
    'feature_highlight',
    'at_risk_winback',
    'churned_reactivation',
    'trial_expiring',
    'upsell_ready',
    'custom_segment',
  ] as const;

  it('has exactly 9 values', () => {
    expect(TriggerRule.options).toHaveLength(9);
  });

  it('contains all expected trigger rule values', () => {
    for (const value of expectedValues) {
      expect(TriggerRule.parse(value)).toBe(value);
    }
  });

  it('rejects an unknown trigger rule', () => {
    expect(() => TriggerRule.parse('unknown_rule')).toThrow();
  });
});

describe('FrequencyPreset', () => {
  it('has exactly 3 values', () => {
    expect(FrequencyPreset.options).toHaveLength(3);
  });

  it('accepts lite, balanced, aggressive', () => {
    expect(FrequencyPreset.parse('lite')).toBe('lite');
    expect(FrequencyPreset.parse('balanced')).toBe('balanced');
    expect(FrequencyPreset.parse('aggressive')).toBe('aggressive');
  });

  it('rejects an unknown preset', () => {
    expect(() => FrequencyPreset.parse('medium')).toThrow();
  });
});

describe('DraftStatus', () => {
  it('accepts all valid status values', () => {
    const statuses = [
      'pending',
      'approved',
      'edited',
      'auto_sent',
      'postponed',
      'skipped',
      'escalated',
      'expired',
    ] as const;
    for (const s of statuses) {
      expect(DraftStatus.parse(s)).toBe(s);
    }
  });

  it('rejects an unknown status', () => {
    expect(() => DraftStatus.parse('archived')).toThrow();
  });
});

describe('DeadlineHoursSchema', () => {
  it('accepts all allowed numeric values', () => {
    const allowed = [1, 2, 3, 4, 8, 24] as const;
    for (const v of allowed) {
      expect(DeadlineHoursSchema.parse(v)).toBe(v);
    }
  });

  it('rejects 5 (not in allowed set)', () => {
    expect(() => DeadlineHoursSchema.parse(5)).toThrow(/deadline_hours must be one of/);
  });

  it('rejects 0 (not in allowed set)', () => {
    expect(() => DeadlineHoursSchema.parse(0)).toThrow(/deadline_hours must be one of/);
  });

  it('rejects -1 (not in allowed set)', () => {
    expect(() => DeadlineHoursSchema.parse(-1)).toThrow(/deadline_hours must be one of/);
  });

  it('rejects 25 (not in allowed set)', () => {
    expect(() => DeadlineHoursSchema.parse(25)).toThrow(/deadline_hours must be one of/);
  });

  it('rejects NaN', () => {
    expect(() => DeadlineHoursSchema.parse(NaN)).toThrow();
  });

  it('coerces string "3" to number 3', () => {
    expect(DeadlineHoursSchema.parse('3')).toBe(3);
  });

  it('coerces string "4" to number 4', () => {
    expect(DeadlineHoursSchema.parse('4')).toBe(4);
  });

  it('rejects string "3.5" (coerces to 3.5 which fails refinement)', () => {
    expect(() => DeadlineHoursSchema.parse('3.5')).toThrow(/deadline_hours must be one of/);
  });
});
