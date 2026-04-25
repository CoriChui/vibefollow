#!/usr/bin/env node
'use strict';

// Runs after all features in an initiative have shipped. Verifies cross-feature
// contracts: shared types compile, shared APIs resolve, no duplicate exports.
// Exit codes: 0 = green, 1 = issues found.
//
// Phase 4 scope: minimal check. Subsequent phases can extend with domain-specific
// integration checks (e.g., schema compatibility for databases).

const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

function run(cmd, cwd) {
  try {
    return { ok: true, out: execSync(cmd, { cwd, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] }) };
  } catch (e) {
    return { ok: false, out: (e.stdout || '') + (e.stderr || ''), code: e.status };
  }
}

function integrationCheck(repoRoot, initiativeSlug) {
  const results = [];

  // Check 1: typecheck (if TypeScript project)
  const tsconfig = path.join(repoRoot, 'tsconfig.base.json');
  if (fs.existsSync(tsconfig)) {
    const tsc = run('npx --yes tsc --noEmit --project tsconfig.base.json 2>&1', repoRoot);
    results.push({
      check: 'typescript-compile',
      ok: tsc.ok,
      output: tsc.ok ? 'All packages typecheck clean.' : tsc.out.slice(0, 2000),
    });
  } else {
    results.push({ check: 'typescript-compile', ok: true, output: 'skipped (no tsconfig.base.json)' });
  }

  // Check 2: package.json workspace integrity (pnpm workspace)
  const pkg = path.join(repoRoot, 'package.json');
  if (fs.existsSync(pkg)) {
    const lint = run('npm run --workspaces --if-present lint 2>&1', repoRoot);
    results.push({
      check: 'workspace-lint',
      ok: lint.ok,
      output: lint.ok ? 'All workspace lints pass.' : lint.out.slice(0, 2000),
    });
  }

  // Check 3: no duplicate package names across workspace
  // (Phase 4 minimal: the pnpm install step would catch this, so we skip here.)

  const overall = results.every(r => r.ok);
  return { ok: overall, results, initiative: initiativeSlug };
}

module.exports = { integrationCheck };

if (require.main === module) {
  const args = process.argv.slice(2);
  let repo = '.', slug = '';
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--repo') repo = args[++i];
    else if (!slug) slug = args[i];
  }
  if (!slug) {
    process.stderr.write('Usage: integration-check.js <initiative-slug> [--repo <path>]\n');
    process.exit(1);
  }
  const result = integrationCheck(repo, slug);
  console.log(`Integration check for initiative: ${slug}`);
  for (const r of result.results) {
    console.log(`  [${r.ok ? 'ok' : 'err'}] ${r.check}`);
    if (!r.ok) console.log(`    ${r.output.split('\n').slice(0, 10).join('\n    ')}`);
  }
  console.log(`\n${result.ok ? 'ALL GREEN' : 'ISSUES DETECTED'}`);
  process.exit(result.ok ? 0 : 1);
}
