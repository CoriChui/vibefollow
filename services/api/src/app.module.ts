import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { LoggerModule } from 'nestjs-pino';
import { parseEnv } from '@ai-revenue-manager/shared';
import { EnvelopeInterceptor } from './common/envelope.interceptor.js';
import { HttpErrorFilter } from './common/http-error.filter.js';
import { LuxonProvider } from './common/luxon.provider.js';
import { getLoggerConfig } from './common/logger.config.js';
import { HealthModule } from './health/health.module.js';
import { PrismaModule } from './database/prisma.module.js';
import { QueuesModule } from './queues/queues.module.js';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      validate: (config: Record<string, unknown>) => parseEnv(config),
      expandVariables: true,
    }),
    LoggerModule.forRoot(getLoggerConfig()),
    PrismaModule,
    QueuesModule,
    HealthModule,
  ],
  providers: [EnvelopeInterceptor, HttpErrorFilter, LuxonProvider],
})
export class AppModule {}
