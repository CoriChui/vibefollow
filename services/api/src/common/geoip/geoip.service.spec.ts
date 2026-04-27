/**
 * GeoIpService unit tests.
 * TZ=UTC enforced by jest.setup.cjs.
 */

import { Test, TestingModule } from '@nestjs/testing';
import { GeoIpService } from './geoip.service.js';

// ── Helpers ────────────────────────────────────────────────────────────────────

function makeOkResponse(body: object): Response {
  return {
    ok: true,
    json: () => Promise.resolve(body),
  } as unknown as Response;
}

function makeErrorResponse(status = 500): Response {
  return {
    ok: false,
    status,
    json: () => Promise.resolve({}),
  } as unknown as Response;
}

// ── Suite ─────────────────────────────────────────────────────────────────────

describe('GeoIpService', () => {
  let service: GeoIpService;

  beforeEach(async () => {
    jest.clearAllMocks();
    global.fetch = jest.fn();

    const module: TestingModule = await Test.createTestingModule({
      providers: [GeoIpService],
    }).compile();

    service = module.get<GeoIpService>(GeoIpService);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  // ── Happy path ────────────────────────────────────────────────────────────

  it('returns timezone string on success response', async () => {
    (global.fetch as jest.Mock).mockResolvedValue(
      makeOkResponse({ status: 'success', timezone: 'America/New_York' }),
    );

    const result = await service.resolveTimezone('8.8.8.8');
    expect(result).toBe('America/New_York');
  });

  // ── Error paths ────────────────────────────────────────────────────────────

  it('returns null on non-200 response', async () => {
    (global.fetch as jest.Mock).mockResolvedValue(makeErrorResponse(429));

    const result = await service.resolveTimezone('8.8.8.8');
    expect(result).toBeNull();
  });

  it('returns null when status field is "fail"', async () => {
    (global.fetch as jest.Mock).mockResolvedValue(
      makeOkResponse({ status: 'fail', message: 'private range' }),
    );

    const result = await service.resolveTimezone('8.8.8.8');
    expect(result).toBeNull();
  });

  it('returns null on AbortError (timeout)', async () => {
    const abortError = new DOMException('The operation was aborted.', 'AbortError');
    (global.fetch as jest.Mock).mockRejectedValue(abortError);

    const result = await service.resolveTimezone('8.8.8.8');
    expect(result).toBeNull();
  });

  it('returns null on network error (fetch throws)', async () => {
    (global.fetch as jest.Mock).mockRejectedValue(new Error('Network error'));

    const result = await service.resolveTimezone('8.8.8.8');
    expect(result).toBeNull();
  });

  // ── Private IPs ────────────────────────────────────────────────────────────

  it.each([
    ['192.168.1.1'],
    ['127.0.0.1'],
    ['10.0.0.1'],
    ['10.255.255.255'],
    ['172.16.0.1'],
    ['172.31.255.255'],
  ])('returns null without HTTP call for private IPv4 %s', async (ip) => {
    const result = await service.resolveTimezone(ip);
    expect(result).toBeNull();
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it('returns null without HTTP call for IPv6 loopback ::1', async () => {
    const result = await service.resolveTimezone('::1');
    expect(result).toBeNull();
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it('returns null without HTTP call for IPv6-mapped IPv4 ::ffff:127.0.0.1', async () => {
    const result = await service.resolveTimezone('::ffff:127.0.0.1');
    expect(result).toBeNull();
    expect(global.fetch).not.toHaveBeenCalled();
  });

  // ── Caching ────────────────────────────────────────────────────────────────

  it('returns cached value on second call for same public IP (fetch called only once)', async () => {
    (global.fetch as jest.Mock).mockResolvedValue(
      makeOkResponse({ status: 'success', timezone: 'Europe/London' }),
    );

    const first = await service.resolveTimezone('1.2.3.4');
    const second = await service.resolveTimezone('1.2.3.4');

    expect(first).toBe('Europe/London');
    expect(second).toBe('Europe/London');
    expect(global.fetch).toHaveBeenCalledTimes(1);
  });
});
