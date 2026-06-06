import { sniffImageMediaType } from './vision-pass.js';

const b64 = (bytes: number[]): string => Buffer.from(bytes).toString('base64');

describe('sniffImageMediaType', () => {
  it('detects PNG from magic bytes', () => {
    expect(sniffImageMediaType(b64([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))).toBe(
      'image/png',
    );
  });

  it('detects JPEG from magic bytes', () => {
    expect(sniffImageMediaType(b64([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46]))).toBe(
      'image/jpeg',
    );
  });

  it('detects GIF from magic bytes', () => {
    expect(sniffImageMediaType(b64([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0x01, 0x00]))).toBe(
      'image/gif',
    );
  });

  it('detects WebP from RIFF/WEBP signature', () => {
    expect(
      sniffImageMediaType(
        b64([0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50]),
      ),
    ).toBe('image/webp');
  });

  it('returns null for unsupported formats (SVG/text)', () => {
    expect(sniffImageMediaType(Buffer.from('<svg xmlns="…">').toString('base64'))).toBeNull();
  });

  it('returns null for AVIF (ftyp box, not accepted by the API)', () => {
    expect(
      sniffImageMediaType(
        b64([0x00, 0x00, 0x00, 0x1c, 0x66, 0x74, 0x79, 0x70, 0x61, 0x76, 0x69, 0x66]),
      ),
    ).toBeNull();
  });

  it('returns null for empty input', () => {
    expect(sniffImageMediaType('')).toBeNull();
  });
});
