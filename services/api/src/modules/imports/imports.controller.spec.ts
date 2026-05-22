/**
 * Unit tests for ImportsController.
 *
 * Each endpoint is a thin pass-through: enforce the projects.getOwned
 * ownership check, then delegate to ImportsService. We mock both and
 * verify the wiring.
 */

import { Test, TestingModule } from '@nestjs/testing';
import type { Response } from 'express';
import { ProjectsService } from '../projects/projects.service.js';
import { ImportsController } from './imports.controller.js';
import { ImportsService } from './imports.service.js';

const FOUNDER = { id: 'founder-1' };
const PROJECT_ID = '00000000-0000-4000-8000-000000000001';
const JOB_ID = '00000000-0000-4000-8000-000000000002';

function makeJob() {
  return {
    id: JOB_ID,
    projectId: PROJECT_ID,
    status: 'mapping_pending',
    filename: 'users.csv',
    sizeBytes: 100,
    detectedHeaders: ['Email'],
    aiMapping: null,
    columnMapping: null,
    fireWelcomeEmails: false,
    rowsTotal: 0,
    rowsCreated: 0,
    rowsUpdated: 0,
    rowsSkipped: 0,
    rowsErrored: 0,
    startedAt: null,
    finishedAt: null,
    errorMessage: null,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
}

describe('ImportsController', () => {
  let controller: ImportsController;
  let projects: { getOwned: jest.Mock };
  let imports: {
    create: jest.Mock;
    list: jest.Mock;
    get: jest.Mock;
    getPreview: jest.Mock;
    confirm: jest.Mock;
    cancel: jest.Mock;
    getErrors: jest.Mock;
    getErrorCsvBytes: jest.Mock;
  };

  beforeEach(async () => {
    projects = { getOwned: jest.fn().mockResolvedValue({ id: PROJECT_ID }) };
    imports = {
      create: jest.fn().mockResolvedValue(makeJob()),
      list: jest.fn().mockResolvedValue([makeJob()]),
      get: jest.fn().mockResolvedValue(makeJob()),
      getPreview: jest.fn().mockResolvedValue({ headers: ['Email'], rows: [] }),
      confirm: jest.fn().mockResolvedValue(makeJob()),
      cancel: jest.fn().mockResolvedValue(makeJob()),
      getErrors: jest.fn().mockResolvedValue([]),
      getErrorCsvBytes: jest.fn().mockResolvedValue({
        bytes: Buffer.from('row,code\n', 'utf-8'),
        filename: 'users.errors.csv',
      }),
    };

    const module: TestingModule = await Test.createTestingModule({
      controllers: [ImportsController],
      providers: [
        { provide: ProjectsService, useValue: projects },
        { provide: ImportsService, useValue: imports },
      ],
    }).compile();

    controller = module.get(ImportsController);
  });

  it('upload — enforces ownership and delegates', async () => {
    const file = {
      buffer: Buffer.from('Email\na@b.com\n'),
      originalname: 'users.csv',
      size: 20,
    } as Express.Multer.File;
    const result = await controller.upload(FOUNDER, PROJECT_ID, file);
    expect(projects.getOwned).toHaveBeenCalledWith(FOUNDER.id, PROJECT_ID);
    expect(imports.create).toHaveBeenCalledWith(FOUNDER.id, PROJECT_ID, file);
    expect(result.data.id).toBe(JOB_ID);
  });

  it('list — passes parsed limit through', async () => {
    const result = await controller.list(FOUNDER, PROJECT_ID, '50');
    expect(imports.list).toHaveBeenCalledWith(PROJECT_ID, 50);
    expect(result.data).toHaveLength(1);
  });

  it('list — defaults limit when query missing', async () => {
    await controller.list(FOUNDER, PROJECT_ID, undefined);
    expect(imports.list).toHaveBeenCalledWith(PROJECT_ID, 20);
  });

  it('list — caps limit at 100', async () => {
    await controller.list(FOUNDER, PROJECT_ID, '9999');
    expect(imports.list).toHaveBeenCalledWith(PROJECT_ID, 100);
  });

  it('get — delegates', async () => {
    const result = await controller.get(FOUNDER, PROJECT_ID, JOB_ID);
    expect(imports.get).toHaveBeenCalledWith(PROJECT_ID, JOB_ID);
    expect(result.data.id).toBe(JOB_ID);
  });

  it('preview — delegates', async () => {
    const result = await controller.preview(FOUNDER, PROJECT_ID, JOB_ID);
    expect(imports.getPreview).toHaveBeenCalledWith(PROJECT_ID, JOB_ID);
    expect(result.data.headers).toEqual(['Email']);
  });

  it('confirm — passes mapping + welcome toggle through', async () => {
    const dto = {
      columnMapping: {
        email: 'Email',
        external_user_id: null,
        signup_at: null,
        timezone: null,
        first_name: null,
        last_name: null,
        traits: [],
      },
      fireWelcomeEmails: true,
    };
    await controller.confirm(FOUNDER, PROJECT_ID, JOB_ID, dto);
    expect(imports.confirm).toHaveBeenCalledWith(PROJECT_ID, JOB_ID, dto);
  });

  it('cancel — delegates', async () => {
    await controller.cancel(FOUNDER, PROJECT_ID, JOB_ID);
    expect(imports.cancel).toHaveBeenCalledWith(PROJECT_ID, JOB_ID);
  });

  it('errors — passes parsed limit and defaults', async () => {
    await controller.errors(FOUNDER, PROJECT_ID, JOB_ID, '50');
    expect(imports.getErrors).toHaveBeenCalledWith(PROJECT_ID, JOB_ID, 50);

    imports.getErrors.mockClear();
    await controller.errors(FOUNDER, PROJECT_ID, JOB_ID, undefined);
    expect(imports.getErrors).toHaveBeenCalledWith(PROJECT_ID, JOB_ID, 100);
  });

  it('errorsCsv — sets attachment headers + sends bytes', async () => {
    const res = {
      setHeader: jest.fn(),
      send: jest.fn(),
    } as unknown as Response;
    await controller.errorsCsv(FOUNDER, PROJECT_ID, JOB_ID, res);
    expect(res.setHeader).toHaveBeenCalledWith('Content-Type', 'text/csv; charset=utf-8');
    expect(res.setHeader).toHaveBeenCalledWith(
      'Content-Disposition',
      'attachment; filename="users.errors.csv"',
    );
    expect(res.send).toHaveBeenCalled();
  });
});
