import { OnboardingImportExtraction } from './onboarding-import';

const validPayload: OnboardingImportExtraction = {
  product_name: 'Acme SaaS',
  value_prop: 'Save 10× the time on invoicing',
  tariffs: [
    { name: 'Starter', price: '$29/mo', summary: 'Up to 5 users' },
    { name: 'Pro', summary: 'Unlimited users' },
  ],
  features: [{ name: 'Auto-invoicing', summary: 'Generates invoices automatically' }],
};

describe('OnboardingImportExtraction', () => {
  it('round-trips a valid payload', () => {
    const result = OnboardingImportExtraction.parse(validPayload);
    expect(result.product_name).toBe('Acme SaaS');
    expect(result.tariffs).toHaveLength(2);
    expect(result.features[0].name).toBe('Auto-invoicing');
  });

  it('accepts tariff without optional price', () => {
    const result = OnboardingImportExtraction.parse({
      ...validPayload,
      tariffs: [{ name: 'Free', summary: 'Basic access' }],
    });
    expect(result.tariffs[0].price).toBeUndefined();
  });

  it('rejects extra key at root level (strict)', () => {
    const raw = { ...validPayload, unexpected_field: 'oops' };
    expect(() => OnboardingImportExtraction.parse(raw)).toThrow();
  });

  it('rejects extra key inside tariff (strict)', () => {
    const raw = {
      ...validPayload,
      tariffs: [{ name: 'Pro', summary: 'Good plan', extra_key: 'bad' }],
    };
    expect(() => OnboardingImportExtraction.parse(raw)).toThrow();
  });

  it('rejects extra key inside feature (strict)', () => {
    const raw = {
      ...validPayload,
      features: [{ name: 'X', summary: 'Y', extra_key: 'bad' }],
    };
    expect(() => OnboardingImportExtraction.parse(raw)).toThrow();
  });

  it('rejects missing required field product_name', () => {
    const { product_name: _removed, ...rest } = validPayload;
    expect(() => OnboardingImportExtraction.parse(rest)).toThrow(/product_name/);
  });

  it('rejects missing required field value_prop', () => {
    const { value_prop: _removed, ...rest } = validPayload;
    expect(() => OnboardingImportExtraction.parse(rest)).toThrow(/value_prop/);
  });

  it('rejects non-array tariffs', () => {
    const raw = { ...validPayload, tariffs: 'not-an-array' };
    expect(() => OnboardingImportExtraction.parse(raw)).toThrow(/tariffs/);
  });

  it('rejects empty product_name string', () => {
    const raw = { ...validPayload, product_name: '' };
    expect(() => OnboardingImportExtraction.parse(raw)).toThrow(/product_name/);
  });
});
