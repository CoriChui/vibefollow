import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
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
import { AuthModule } from './modules/auth/auth.module.js';
import { JwtAuthGuard } from './modules/auth/guards/jwt-auth.guard.js';
import { ProjectsModule } from './modules/projects/projects.module.js';
import { BillingModule } from './modules/billing/billing.module.js';
import { AdminModule } from './modules/admin/admin.module.js';
import { ApiKeysModule } from './modules/api-keys/api-keys.module.js';
import { KeyActionsModule } from './modules/key-actions/key-actions.module.js';
import { IngestModule } from './modules/ingest/ingest.module.js';
import { TrackedUsersModule } from './modules/tracked-users/tracked-users.module.js';
import { KnowledgeBaseModule } from './modules/knowledge-base/knowledge-base.module.js';
import { OnboardingImportModule } from './modules/knowledge-base/onboarding-import/onboarding-import.module.js';
import { AiEngineModule } from './modules/ai-engine/index.js';
import { DraftsModule } from './modules/drafts/drafts.module.js';
import { RedisModule } from './common/redis/redis.module.js';
import { RateLimitModule } from './common/rate-limit/rate-limit.module.js';
import { IdempotencyModule } from './common/idempotency/idempotency.module.js';
import { EmailDomainsModule } from './modules/email-domains/email-domains.module.js';
import { EmailSendingModule } from './modules/email-sending/email-sending.module.js';
import { ReplyHandlingModule } from './modules/reply-handling/reply-handling.module.js';
import { MeteringModule } from './modules/metering/metering.module.js';
import { BenchmarksModule } from './modules/benchmarks/benchmarks.module.js';
import { InsightsModule } from './modules/insights/insights.module.js';
import { ImportsModule } from './modules/imports/imports.module.js';
import { SettingsModule } from './modules/settings/settings.module.js';
import { ChatModule } from './modules/chat/index.js';
import { McpLoopbackModule } from './modules/mcp-loopback/mcp-loopback.module.js';
import { AgentActionsModule } from './modules/agent-actions/agent-actions.module.js';
import { MetaModule } from './modules/meta/meta.module.js';
import { TelegramModule } from './modules/telegram/telegram.module.js';
import { BrandProfileModule } from './modules/brand-profile/brand-profile.module.js';
import { TemplatesModule } from './modules/templates/templates.module.js';
import { TriggerRulesModule } from './modules/trigger-rules/trigger-rules.module.js';
import { AudiencesModule } from './modules/audiences/index.js';
import { SequencesModule } from './modules/sequences/index.js';
import { WebhooksModule } from './modules/webhooks/index.js';
import { OnboardingStarterModule } from './modules/onboarding-starter/onboarding-starter.module.js';
import { StripeConnectorModule } from './modules/stripe-connector/stripe-connector.module.js';
import { DemoModule } from './modules/demo/demo.module.js';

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
    RedisModule,
    RateLimitModule,
    IdempotencyModule,
    AiEngineModule,
    AgentActionsModule,
    MetaModule,
    TelegramModule,
    ApiKeysModule,
    AudiencesModule,
    AuthModule,
    SequencesModule,
    BrandProfileModule,
    ChatModule,
    TemplatesModule,
    TriggerRulesModule,
    DraftsModule,
    EmailDomainsModule,
    EmailSendingModule,
    HealthModule,
    IngestModule,
    BenchmarksModule,
    InsightsModule,
    ImportsModule,
    KeyActionsModule,
    KnowledgeBaseModule,
    McpLoopbackModule,
    MeteringModule,
    OnboardingImportModule,
    ProjectsModule,
    BillingModule,
    AdminModule,
    ReplyHandlingModule,
    SettingsModule,
    TrackedUsersModule,
    WebhooksModule,
    OnboardingStarterModule,
    StripeConnectorModule,
    DemoModule,
  ],
  providers: [
    EnvelopeInterceptor,
    HttpErrorFilter,
    LuxonProvider,
    {
      provide: APP_GUARD,
      useClass: JwtAuthGuard,
    },
  ],
})
export class AppModule {}
