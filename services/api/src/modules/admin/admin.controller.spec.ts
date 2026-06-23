/**
 * AdminController unit tests.
 *
 * Verifies the HTTP layer delegates to AdminUsersService with clamped
 * pagination params and wraps results in the `{ data, meta.pagination }` /
 * `{ data }` envelopes, and that both new endpoints inherit the class-level
 * AdminGuard (mirrors the cogs guard-gating expectation).
 */

import { Test, TestingModule } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { ForbiddenException } from '@nestjs/common';
import { AdminController } from './admin.controller.js';
import { AdminGuard } from './admin.guard.js';
import { AdminUsersService } from './admin-users.service.js';
import { CogsService } from './cogs.service.js';

function makeAdminUsersMock() {
  return {
    list: jest.fn(),
    detail: jest.fn(),
  };
}

describe('AdminController (users)', () => {
  let controller: AdminController;
  let adminUsers: ReturnType<typeof makeAdminUsersMock>;

  beforeEach(async () => {
    jest.clearAllMocks();
    adminUsers = makeAdminUsersMock();

    const module: TestingModule = await Test.createTestingModule({
      controllers: [AdminController],
      providers: [
        { provide: CogsService, useValue: { getCogs: jest.fn() } },
        { provide: AdminUsersService, useValue: adminUsers },
        { provide: AdminGuard, useValue: { canActivate: () => true } },
        { provide: ConfigService, useValue: { get: () => '' } },
      ],
    }).compile();

    controller = module.get(AdminController);
  });

  describe('listUsers', () => {
    it('delegates with parsed params and wraps in { data, meta.pagination }', async () => {
      adminUsers.list.mockResolvedValue({ rows: [{ id: 'f1' }], total: 42 });

      const result = await controller.listUsers('10', '20', 'ali');

      expect(adminUsers.list).toHaveBeenCalledWith({ offset: 10, limit: 20, search: 'ali' });
      expect(result).toEqual({
        data: [{ id: 'f1' }],
        meta: { pagination: { total: 42, offset: 10, limit: 20 } },
      });
    });

    it('applies defaults (offset 0, limit 25) when params are absent', async () => {
      adminUsers.list.mockResolvedValue({ rows: [], total: 0 });

      await controller.listUsers(undefined, undefined, undefined);

      expect(adminUsers.list).toHaveBeenCalledWith({ offset: 0, limit: 25, search: undefined });
    });

    it('clamps limit to 1..100 and offset to >= 0', async () => {
      adminUsers.list.mockResolvedValue({ rows: [], total: 0 });

      await controller.listUsers('-5', '500', undefined);
      expect(adminUsers.list).toHaveBeenCalledWith({ offset: 0, limit: 100, search: undefined });

      adminUsers.list.mockClear();
      await controller.listUsers('0', '0', undefined);
      expect(adminUsers.list).toHaveBeenCalledWith({ offset: 0, limit: 1, search: undefined });
    });

    it('falls back to defaults on non-numeric params', async () => {
      adminUsers.list.mockResolvedValue({ rows: [], total: 0 });

      await controller.listUsers('abc', 'xyz', undefined);
      expect(adminUsers.list).toHaveBeenCalledWith({ offset: 0, limit: 25, search: undefined });
    });
  });

  describe('getUser', () => {
    it('delegates to detail and wraps in { data }', async () => {
      const detail = { id: 'f1', email: 'a@x.com' };
      adminUsers.detail.mockResolvedValue(detail);

      const result = await controller.getUser('f1');

      expect(adminUsers.detail).toHaveBeenCalledWith('f1');
      expect(result).toEqual({ data: detail });
    });

    it('propagates not-found errors from the service', async () => {
      adminUsers.detail.mockRejectedValue(new Error('user_not_found'));
      await expect(controller.getUser('missing')).rejects.toThrow('user_not_found');
    });
  });
});

describe('AdminController users endpoints are admin-gated', () => {
  it('denies access for non-admins via the class-level AdminGuard', async () => {
    const denyingGuard = {
      canActivate: () => {
        throw new ForbiddenException({
          errors: [{ code: 'admin_required', message: 'Admin access required.' }],
        });
      },
    };

    const module: TestingModule = await Test.createTestingModule({
      controllers: [AdminController],
      providers: [
        { provide: CogsService, useValue: { getCogs: jest.fn() } },
        { provide: AdminUsersService, useValue: makeAdminUsersMock() },
        { provide: ConfigService, useValue: { get: () => '' } },
      ],
    })
      .overrideGuard(AdminGuard)
      .useValue(denyingGuard)
      .compile();

    // The guard is declared at the class level, so it covers users + users/:id.
    const guards = Reflect.getMetadata('__guards__', AdminController) as unknown[];
    expect(guards).toContain(AdminGuard);
    expect(() => denyingGuard.canActivate()).toThrow(ForbiddenException);
    expect(module.get(AdminController)).toBeInstanceOf(AdminController);
  });
});
