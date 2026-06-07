import { fillSamplePlaceholders } from './fill-sample-placeholders.js';

describe('fillSamplePlaceholders', () => {
  it('substitutes the founder first name', () => {
    expect(fillSamplePlaceholders('Hi {{first_name}},', 'Konstantin Tsoy')).toBe('Hi Konstantin,');
  });

  it('falls back to "there" when the founder has no name', () => {
    expect(fillSamplePlaceholders('Hi {{first_name}},', null)).toBe('Hi there,');
    expect(fillSamplePlaceholders('Hi {{first_name}},', '   ')).toBe('Hi there,');
  });

  it('substitutes every occurrence and the other known tokens', () => {
    const input =
      '{{first_name}} / {{first_name}} — {{full_name}} <{{email}}> at {{company}}{{last_name}}';
    expect(fillSamplePlaceholders(input, 'Ada Lovelace')).toBe(
      'Ada / Ada — Ada Lovelace <> at your team',
    );
  });

  it('leaves text without tokens untouched', () => {
    expect(fillSamplePlaceholders('<p>No tokens here</p>', 'Ada')).toBe('<p>No tokens here</p>');
  });
});
