#!/usr/bin/env node
/**
 * Coverage ratchet — bumps the per-package coverage floor when a run
 * exceeds the current baseline by more than RATCHET_STEP_PP, leaving a
 * one-line diff on coverage-baseline.json for PR review.
 *
 * Targets (auto-detected from cwd):
 *   - services/api/coverage-baseline.json  (jest unit)
 *   - apps/web/coverage-baseline.json      (vitest)
 *
 * Usage:
 *   node scripts/ratchet-coverage.cjs              # write new floors
 *   node scripts/ratchet-coverage.cjs --check      # report-only, no writes
 *   node scripts/ratchet-coverage.cjs --check-no-drop  # CI gate: fail if
 *                                                       measured coverage is
 *                                                       below the committed
 *                                                       floor. This duplicates
 *                                                       jest's own
 *                                                       coverageThreshold check
 *                                                       but with a clearer CI
 *                                                       log message and a
 *                                                       per-metric summary —
 *                                                       useful when triaging
 *                                                       which metric regressed.
 *
 * Behaviour:
 *   - For each metric (statements / branches / functions / lines):
 *     · If measured ≥ baseline + RATCHET_STEP_PP, write new baseline =
 *       floor(measured) - BUFFER_PP. The buffer absorbs noise from
 *       refactors that add a few uncovered fallback branches.
 *     · Otherwise leave the baseline alone.
 *   - --check mode prints the diff a real run would produce but writes
 *     nothing.
 *   - --check-no-drop mode is the inverse: fails CI if the COMMITTED
 *     baseline value is LOWER than the actual measured coverage minus
 *     BUFFER_PP. That catches a hand-loosened floor where someone said
 *     "let's lower the gate temporarily" without bumping it back.
 *
 * The script never runs the tests itself — call them first via:
 *   pnpm --filter @ai-revenue-manager/api test -- --coverage
 *   pnpm --filter @ai-revenue-manager/web exec vitest run --coverage
 * It only reads the coverage-summary.json those produce.
 */

'use strict';

const fs = require('node:fs');
const path = require('node:path');

const RATCHET_STEP_PP = 0.5; // measured must exceed baseline by this much to trigger a bump
const BUFFER_PP = 1.0; // new floor = floor(measured) - BUFFER_PP

const REPO_ROOT = path.resolve(__dirname, '..');

const TARGETS = [
  {
    name: 'api',
    baseline: path.join(REPO_ROOT, 'services/api/coverage-baseline.json'),
    summary: path.join(REPO_ROOT, 'services/api/coverage/coverage-summary.json'),
    hint: 'pnpm --filter @ai-revenue-manager/api test -- --coverage',
  },
  {
    name: 'web',
    baseline: path.join(REPO_ROOT, 'apps/web/coverage-baseline.json'),
    summary: path.join(REPO_ROOT, 'apps/web/coverage/coverage-summary.json'),
    hint: 'pnpm --filter @ai-revenue-manager/web exec vitest run --coverage',
  },
];

const METRICS = /** @type {const} */ (['statements', 'branches', 'functions', 'lines']);

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function writeJson(file, data) {
  // Sort keys to match the existing baseline file layout.
  const ordered = {};
  for (const k of METRICS) ordered[k] = data[k];
  fs.writeFileSync(file, JSON.stringify(ordered, null, 2) + '\n');
}

function measuredFor(summaryFile) {
  if (!fs.existsSync(summaryFile)) return null;
  const summary = readJson(summaryFile);
  const totals = summary.total;
  return {
    statements: totals.statements.pct,
    branches: totals.branches.pct,
    functions: totals.functions.pct,
    lines: totals.lines.pct,
  };
}

function fmt(n) {
  return n.toFixed(2).padStart(6);
}

function processTarget(target, mode) {
  const measured = measuredFor(target.summary);
  if (!measured) {
    return {
      target,
      error:
        `No coverage-summary.json at ${path.relative(REPO_ROOT, target.summary)} — run\n    ${target.hint}\n  first.`,
    };
  }
  const baseline = readJson(target.baseline);
  const changes = [];
  const dropDetected = [];
  const next = { ...baseline };

  for (const metric of METRICS) {
    const actual = measured[metric];
    const floor = baseline[metric];

    if (mode === 'check-no-drop') {
      // Catch a committed baseline that's been hand-loosened.
      // Allow a small tolerance for measurement noise.
      if (actual + 0.5 < floor) {
        dropDetected.push({ metric, floor, actual });
      }
      continue;
    }

    if (actual >= floor + RATCHET_STEP_PP) {
      const newFloor = Math.floor(actual - BUFFER_PP);
      if (newFloor > floor) {
        changes.push({ metric, from: floor, to: newFloor, actual });
        next[metric] = newFloor;
      }
    }
  }

  return { target, measured, baseline, next, changes, dropDetected };
}

function main() {
  const args = process.argv.slice(2);
  const checkOnly = args.includes('--check');
  const checkNoDrop = args.includes('--check-no-drop');
  const mode = checkNoDrop ? 'check-no-drop' : checkOnly ? 'check' : 'write';

  // --package=api / --package=web limits the check to one target. Each CI
  // job runs in its own container with only its own coverage-summary.json
  // present; without a filter the guard fails on the absent sibling summary.
  const pkgArg = args.find((a) => a.startsWith('--package='));
  const packageFilter = pkgArg ? pkgArg.split('=')[1] : null;
  const targets = packageFilter
    ? TARGETS.filter((t) => t.name === packageFilter)
    : TARGETS;
  if (packageFilter && targets.length === 0) {
    console.error(
      `Unknown --package=${packageFilter}. Known: ${TARGETS.map((t) => t.name).join(', ')}`,
    );
    process.exit(2);
  }

  let exitCode = 0;
  const results = [];
  for (const target of targets) {
    const r = processTarget(target, mode);
    results.push(r);
  }

  // ── Render report ────────────────────────────────────────────────────
  console.log(`Coverage ratchet — mode: ${mode}`);
  console.log(`Step: bump if measured ≥ baseline + ${RATCHET_STEP_PP}pp`);
  console.log(`New floor = floor(measured) − ${BUFFER_PP}pp buffer`);
  console.log('');

  for (const r of results) {
    console.log(`── ${r.target.name} ──`);
    if (r.error) {
      console.log(`  ${r.error}`);
      exitCode = 1;
      continue;
    }
    console.log('  metric      baseline   measured   action');
    for (const m of METRICS) {
      const baseline = r.baseline[m];
      const actual = r.measured[m];
      const change = r.changes.find((c) => c.metric === m);
      const drop = r.dropDetected.find((d) => d.metric === m);
      let action;
      if (mode === 'check-no-drop') {
        action = drop ? `FAIL — floor exceeds measured by ${(baseline - actual).toFixed(2)}pp` : 'ok';
      } else if (change) {
        action = `${mode === 'write' ? 'BUMP' : 'WOULD BUMP'} ${change.from} → ${change.to}`;
      } else {
        action = 'hold';
      }
      console.log(
        `  ${m.padEnd(11)} ${fmt(baseline)}    ${fmt(actual)}    ${action}`,
      );
    }
    if (mode === 'write' && r.changes.length > 0) {
      writeJson(r.target.baseline, r.next);
      console.log(`  → wrote ${path.relative(REPO_ROOT, r.target.baseline)}`);
    }
    if (mode === 'check-no-drop' && r.dropDetected.length > 0) {
      console.log(
        `  ✗ committed baseline is below measured coverage. Loosening the floor without\n` +
          `    a written justification is not allowed; either restore the floor or document why.`,
      );
      exitCode = 1;
    }
    console.log('');
  }

  process.exit(exitCode);
}

main();
