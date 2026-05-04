/**
 * TriggerRulesModule
 *
 * Provides:
 *   - DryRunCountService — used by chat tools (af_compose_trigger_rule)
 *     and the REST controller (POST .../dry-run).
 *   - TriggerRulesService — business logic for REST endpoints.
 *   - TriggerRulesController — REST surface for founder-direct CRUD.
 *
 * The compiler (compilePredicate) is exported as a plain function from
 * dsl/compile-predicate.ts and should be imported directly — it needs no
 * DI context and has no side effects.
 */

import { Module } from '@nestjs/common';
import { DryRunCountService } from './dry-run-count.service.js';
import { TriggerRulesService } from './trigger-rules.service.js';
import { TriggerRulesController } from './trigger-rules.controller.js';
import { ProjectsModule } from '../projects/projects.module.js';

@Module({
  imports: [ProjectsModule],
  providers: [DryRunCountService, TriggerRulesService],
  controllers: [TriggerRulesController],
  exports: [DryRunCountService, TriggerRulesService],
})
export class TriggerRulesModule {}
