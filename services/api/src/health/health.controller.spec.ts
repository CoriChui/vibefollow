import { HealthController } from './health.controller.js';

describe('HealthController', () => {
  let controller: HealthController;

  beforeEach(() => {
    controller = new HealthController();
  });

  it('returns status ok', () => {
    const result = controller.check();
    expect(result.status).toBe('ok');
  });

  it('returns uptime_s as a number', () => {
    const result = controller.check();
    expect(typeof result.uptime_s).toBe('number');
    expect(result.uptime_s).toBeGreaterThanOrEqual(0);
  });

  it('returns version as a string', () => {
    const result = controller.check();
    expect(typeof result.version).toBe('string');
  });
});
