/**
 * trigger-rules public barrel.
 *
 * Exports the module + service (for DI) and the DSL helpers (for direct import
 * by AudiencesModule and any other module that needs to compile predicates
 * without going through HTTP).
 */

export { TriggerRulesModule } from './trigger-rules.module.js';
export { TriggerRulesService } from './trigger-rules.service.js';
export { DryRunCountService } from './dry-run-count.service.js';

// DSL helpers — pure functions; no DI context required.
export { compilePredicate, NeedsIndexWarning } from './dsl/compile-predicate.js';
export { PredicateDsl, type PredicateDslType } from './dsl/dsl-types.js';
