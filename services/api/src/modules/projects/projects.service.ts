import { Injectable, NotFoundException } from '@nestjs/common';
import { Project } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service.js';
import { CreateProjectDto } from './dto/create-project.dto.js';

@Injectable()
export class ProjectsService {
  constructor(private readonly prisma: PrismaService) {}

  async create(founderId: string, dto: CreateProjectDto): Promise<Project> {
    return this.prisma.project.create({
      data: {
        founderId,
        name: dto.name,
        timezone: dto.timezone,
      },
    });
  }

  async listForFounder(
    founderId: string,
    opts: { offset: number; limit: number },
  ): Promise<{ rows: Project[]; total: number }> {
    const [rows, total] = await Promise.all([
      this.prisma.project.findMany({
        where: { founderId },
        skip: opts.offset,
        take: opts.limit,
        orderBy: { createdAt: 'asc' },
      }),
      this.prisma.project.count({ where: { founderId } }),
    ]);
    return { rows, total };
  }

  async getOwned(founderId: string, projectId: string): Promise<Project> {
    const project = await this.prisma.project.findFirst({
      where: { id: projectId, founderId },
    });

    if (!project) {
      throw new NotFoundException({ code: 'project_not_found', message: 'Project not found' });
    }

    return project;
  }
}
