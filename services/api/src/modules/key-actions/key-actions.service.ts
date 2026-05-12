import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { KeyAction, Prisma } from '@prisma/client';
import { isStandardEventName } from '@ai-revenue-manager/shared';
import { PrismaService } from '../../database/prisma.service.js';
import { CreateKeyActionDto } from './dto/create-key-action.dto.js';
import { UpdateKeyActionDto } from './dto/update-key-action.dto.js';

@Injectable()
export class KeyActionsService {
  constructor(private readonly prisma: PrismaService) {}

  async create(projectId: string, dto: CreateKeyActionDto): Promise<KeyAction> {
    if (isStandardEventName(dto.name)) {
      throw new BadRequestException({
        errors: [
          {
            code: 'reserved_event_name',
            message: `'${dto.name}' is a built-in lifecycle event and can't be used as a key action.`,
            field: 'name',
          },
        ],
      });
    }
    try {
      return await this.prisma.keyAction.create({
        data: {
          projectId,
          name: dto.name,
          eventNames: dto.eventNames,
          requiredCount: dto.requiredCount ?? 1,
          weight: dto.weight ?? 1,
          position: dto.position ?? 0,
          isConversion: dto.isConversion ?? false,
        },
      });
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        throw new ConflictException({
          errors: [
            {
              code: 'key_action_name_taken',
              message: 'A key action with this name already exists.',
            },
          ],
        });
      }
      throw err;
    }
  }

  async listForProject(projectId: string): Promise<KeyAction[]> {
    return this.prisma.keyAction.findMany({
      where: { projectId },
      orderBy: [{ position: 'asc' }, { createdAt: 'asc' }],
    });
  }

  /**
   * Same as listForProject(), plus the most recent `occurred_at` timestamp
   * across every Event whose name matches the KeyAction's `eventNames`. Used
   * by the Settings → Events UI to render an Active / Inactive indicator —
   * the founder sees instantly whether their backend is actually wiring the
   * event up (R36). One round-trip: aggregate Events once, then map results
   * back to each KeyAction in memory.
   */
  async listForProjectWithLastSeen(
    projectId: string,
  ): Promise<Array<KeyAction & { lastSeenAt: Date | null }>> {
    const [actions, eventRows] = await Promise.all([
      this.listForProject(projectId),
      this.prisma.event.groupBy({
        by: ['name'],
        where: { projectId },
        _max: { occurredAt: true },
      }),
    ]);

    const lastSeenByName = new Map<string, Date>();
    for (const row of eventRows) {
      const occurredAt = row._max.occurredAt;
      if (occurredAt) lastSeenByName.set(row.name, occurredAt);
    }

    return actions.map((action) => {
      let lastSeenAt: Date | null = null;
      for (const eventName of action.eventNames) {
        const seen = lastSeenByName.get(eventName);
        if (seen && (!lastSeenAt || seen > lastSeenAt)) lastSeenAt = seen;
      }
      return { ...action, lastSeenAt };
    });
  }

  async get(projectId: string, id: string): Promise<KeyAction> {
    const row = await this.prisma.keyAction.findFirst({
      where: { id, projectId },
    });

    if (!row) {
      throw new NotFoundException({
        errors: [{ code: 'key_action_not_found', message: 'Key action not found.' }],
      });
    }

    return row;
  }

  async update(projectId: string, id: string, dto: UpdateKeyActionDto): Promise<KeyAction> {
    if (dto.name !== undefined && isStandardEventName(dto.name)) {
      throw new BadRequestException({
        errors: [
          {
            code: 'reserved_event_name',
            message: `'${dto.name}' is a built-in lifecycle event and can't be used as a key action.`,
            field: 'name',
          },
        ],
      });
    }
    try {
      const result = await this.prisma.keyAction.updateMany({
        where: { id, projectId },
        data: dto,
      });

      if (result.count === 0) {
        throw new NotFoundException({
          errors: [{ code: 'key_action_not_found', message: 'Key action not found.' }],
        });
      }

      return this.get(projectId, id);
    } catch (err) {
      if (err instanceof NotFoundException) {
        throw err;
      }
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        throw new ConflictException({
          errors: [
            {
              code: 'key_action_name_taken',
              message: 'A key action with this name already exists.',
            },
          ],
        });
      }
      throw err;
    }
  }

  async delete(projectId: string, id: string): Promise<void> {
    const result = await this.prisma.keyAction.deleteMany({
      where: { id, projectId },
    });

    if (result.count === 0) {
      throw new NotFoundException({
        errors: [{ code: 'key_action_not_found', message: 'Key action not found.' }],
      });
    }
  }
}
