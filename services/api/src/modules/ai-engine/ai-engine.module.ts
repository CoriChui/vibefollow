/**
 * AiEngineModule
 *
 * Wires all AI-engine providers into a single NestJS module:
 *   - Anthropic client + Claude draft generation
 *   - Embedding adapter (OpenAI ada-002 thin wrapper)
 *   - Trigger-rules engine (scheduler, processor, evaluator, 8 rule matchers, gates)
 *   - DraftOrchestrator (the real implementation, bound to AI_ENGINE_DRAFT_ORCHESTRATOR)
 *
 * Import pattern: other modules should `import { AiEngineModule } from './ai-engine/index.js'`.
 *
 * Exports:
 *   - DraftOrchestrator — consumed by feature 07 (draft queue).
 *   - ClaudeDraftService — available for potential reuse in feature 09 (email sending).
 */

import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { PrismaModule } from '../../database/prisma.module.js';
import { KnowledgeBaseModule } from '../knowledge-base/index.js';
import { IngestModule } from '../ingest/ingest.module.js';
import { QueueName } from '../../queues/queue-names.js';

// Anthropic / LLM layer
import { AnthropicProvider } from './anthropic.provider.js';
import { ClaudeDraftService } from './claude-draft.service.js';
import { EmbeddingAdapter } from './embedding.adapter.js';
import { SubjectVariantService } from './subject-variant.service.js';

// Trigger-engine layer
import { TriggerRulesScheduler } from './trigger-engine/trigger-rules.scheduler.js';
import { TriggerRulesProcessor } from './trigger-engine/trigger-rules.processor.js';
import { TriggerEvaluator } from './trigger-engine/trigger.evaluator.js';

// Orchestrator
import { DraftOrchestrator } from './draft-orchestrator.service.js';
import { AI_ENGINE_DRAFT_ORCHESTRATOR } from './trigger-engine/trigger-engine.constants.js';

// Cohort architecture (Phase 2.1 + 2.2 + 4b of cohort-based-draft-generation plan)
import { CohortCacheService } from './cohort/cohort-cache.service.js';
import { CohortDraftGeneratorService } from './cohort/cohort-draft-generator.service.js';
import { CohortOrchestratorService } from './cohort/cohort-orchestrator.service.js';
import { HaikuOpenerGeneratorService } from './cohort/haiku-opener-generator.service.js';
import { CohortCleanupProcessor } from './cohort/cohort-cleanup.processor.js';
import { CohortCleanupScheduler } from './cohort/cohort-cleanup.scheduler.js';

// Trigger-rules DSL module (Stage B)
import { TriggerRulesModule } from '../trigger-rules/trigger-rules.module.js';
import { SequenceEnrollmentModule } from '../sequences/sequence-enrollment.module.js';

@Module({
  imports: [
    PrismaModule,
    KnowledgeBaseModule,
    IngestModule,
    // BullModule is already registered globally by QueuesModule; re-registering
    // the specific queue here ensures the @InjectQueue and @Processor decorators
    // inside this module can resolve correctly.
    BullModule.registerQueue({ name: QueueName.TriggerRules }),
    BullModule.registerQueue({ name: QueueName.CohortCleanup }),
    // DSL compiler + DryRunCountService (Stage B — custom_segment support).
    TriggerRulesModule,
    // Lets the trigger-rules processor enrol survivors into a Sequence when
    // the rule's TriggerRuleConfig has one attached, instead of single-shot
    // draft generation. Narrow module — no AI deps to circular-reference.
    SequenceEnrollmentModule,
  ],
  providers: [
    // Anthropic / LLM
    AnthropicProvider,
    ClaudeDraftService,
    EmbeddingAdapter,
    SubjectVariantService,

    // Trigger-engine
    TriggerRulesScheduler,
    TriggerRulesProcessor,
    TriggerEvaluator,

    // Orchestrator (concrete implementation)
    DraftOrchestrator,

    // Cohort architecture
    CohortCacheService,
    CohortDraftGeneratorService,
    CohortOrchestratorService,
    HaikuOpenerGeneratorService,
    CohortCleanupProcessor,
    CohortCleanupScheduler,

    // Bind the injection token used by TriggerRulesProcessor to the real
    // DraftOrchestrator, replacing the NoOpDraftOrchestrator default.
    {
      provide: AI_ENGINE_DRAFT_ORCHESTRATOR,
      useExisting: DraftOrchestrator,
    },
  ],
  exports: [
    DraftOrchestrator,
    ClaudeDraftService,
    AnthropicProvider,
    EmbeddingAdapter,
    // Cohort path — exported so the trigger-rules processor (in this module)
    // and any external orchestration can reach it.
    CohortOrchestratorService,
    // Export the injection token alongside the concrete class so any module
    // importing AiEngineModule (notably SequencesModule, whose
    // SequenceTickProcessor injects via this token) gets the real orchestrator
    // — not the NoOpDraftOrchestrator silent fallback. Was load-bearing the
    // moment any sequence was attached to a rule.
    AI_ENGINE_DRAFT_ORCHESTRATOR,
  ],
})
export class AiEngineModule {}
