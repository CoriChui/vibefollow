/**
 * TriggerRulesModule
 *
 * Provides the DSL compiler (pure static functions, not a NestJS provider)
 * and the DryRunCountService (NestJS injectable).
 *
 * Exported:
 *   - DryRunCountService — used by chat tools (af_compose_trigger_rule)
 *     and the REST controller (POST .../dry-run).
 *
 * The compiler (compilePredicate) is exported as a plain function from
 * dsl/compile-predicate.ts and should be imported directly — it needs no
 * DI context and has no side effects.
 */

import { Module } from '@nestjs/common';
import { DryRunCountService } from './dry-run-count.service.js';

@Module({
  providers: [DryRunCountService],
  exports: [DryRunCountService],
})
export class TriggerRulesModule {}
