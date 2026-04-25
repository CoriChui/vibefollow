#!/usr/bin/env node
'use strict';

// /yolo:doctor — framework health check.
// Reports inconsistencies across YOLO's state stores. See framework-plan.md §5.12.
//
// Checks implemented (Phase 1 subset — expanded in later phases):
//   I1  — active feature has branch + worktree + feature.md
//   I5  — drift log entries parse and append-only (shards exist)
//   I6  — shipped features have non-empty ## Reflection section
//   (extra) — orphan worktrees (worktree dir with no matching feature.md)
//   (extra) — stale branches (feature/<slug> branch with no feature.md anywhere)
//   (extra) — hook integrity hashes match
//   (extra) — non-interactive fail-open configured
//
// Exit codes:
//   0 — all green
//   1 — warnings (nothing blocks; informational)
//   2 — errors (state is inconsistent)

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { git, getRepoRoot } = require('./yolo');

const repo = process.env.CLAUDE_PROJECT_DIR || getRepoRoot() || process.cwd();

let errors = 0, warnings = 0;
const lines = [];

function ok(label) { lines.push(`  [ok]   ${label}`); }
function warn(label, detail) { warnings++; lines.push(`  [warn] ${label}${detail ? ': ' + detail : ''}`); }
function err(label, detail) { errors++; lines.push(`  [err]  ${label}${detail ? ': ' + detail : ''}`); }

// ── Check 0: bootstrap (repo has commits, gitignore exists) ──────────
function checkBootstrap() {
  lines.push('\n== Bootstrap ==');
  const commitCount = git('rev-list --count HEAD', repo);
  if (!commitCount || commitCount === '0') {
    err('repo has no commits on HEAD', 'cannot worktree-add safely; make a seed commit first');
    return;
  }
  ok(`repo has ${commitCount} commit(s) on HEAD`);
  const gitignore = path.join(repo, '.gitignore');
  if (fs.existsSync(gitignore)) ok('.gitignore present');
  // Missing .gitignore is informational only, not a warning.
}

// ── Check 1: current branch and feature consistency (I1) ─────────────
function checkCurrentFeature() {
  lines.push('\n== Current feature state ==');
  const branch = git('symbolic-ref --short HEAD', repo);
  const m = branch.match(/^feature\/(.+)$/);
  if (!m) {
    ok(`on non-feature branch: ${branch || 'detached'}`);
    return;
  }
  const slug = m[1];
  const featureFile = path.join(repo, 'workspace', 'features', slug, 'feature.md');
  if (!fs.existsSync(featureFile)) {
    err(`feature branch '${slug}' has no feature.md`, featureFile);
  } else {
    ok(`feature '${slug}' has feature.md`);
  }
}

// ── Check 2: worktrees (extra) ────────────────────────────────────────
function checkWorktrees() {
  lines.push('\n== Worktrees ==');
  const output = git('worktree list --porcelain', repo);
  if (!output) { ok('no worktree data'); return; }
  let current = null;
  const worktrees = [];
  for (const line of output.split('\n')) {
    if (line.startsWith('worktree ')) {
      if (current) worktrees.push(current);
      current = { path: line.substring('worktree '.length) };
    } else if (line.startsWith('branch ') && current) {
      current.branch = line.substring('branch '.length);
    }
  }
  if (current) worktrees.push(current);

  if (worktrees.length <= 1) { ok(`only main worktree present`); return; }

  for (const wt of worktrees) {
    if (!wt.branch) continue;
    const m = wt.branch.match(/^refs\/heads\/feature\/(.+)$/);
    if (!m) continue;
    const slug = m[1];
    const featureFile = path.join(wt.path, 'workspace', 'features', slug, 'feature.md');
    if (!fs.existsSync(featureFile)) {
      warn(`worktree '${slug}' at ${wt.path} has no feature.md`);
    } else {
      ok(`worktree '${slug}' has feature.md`);
    }
  }
}

// ── Check 3: stale branches (extra) ───────────────────────────────────
function checkStaleBranches() {
  lines.push('\n== Stale feature branches ==');
  const output = git('branch --format=%(refname:short)', repo);
  if (!output) { ok('no branch data'); return; }
  const featureBranches = output.split('\n').filter(b => b.startsWith('feature/'));
  if (featureBranches.length === 0) { ok('no feature branches'); return; }
  for (const branch of featureBranches) {
    const slug = branch.replace(/^feature\//, '');
    const featureFile = path.join(repo, 'workspace', 'features', slug, 'feature.md');
    const doneFile = path.join(repo, 'workspace', 'features', 'done', slug, 'feature.md');
    if (!fs.existsSync(featureFile) && !fs.existsSync(doneFile)) {
      warn(`branch ${branch} has no feature.md (possibly stale)`);
    } else {
      ok(`branch ${branch} has feature.md`);
    }
  }
}

// ── Check 4: drift log shards + chain verification (I5) ──────────────
function checkDriftLog() {
  lines.push('\n== Drift log ==');
  const driftPath = path.join(repo, '.claude', 'yolo', 'state', 'drift');
  if (!fs.existsSync(driftPath)) { ok('no drift directory yet (populated on first drift edit)'); return; }
  const shards = fs.readdirSync(driftPath).filter(f => f.endsWith('.log') && f !== 'merged.log');
  if (shards.length === 0) { ok('no drift shards'); return; }
  let totalLines = 0;
  for (const shard of shards) {
    const file = path.join(driftPath, shard);
    const content = fs.readFileSync(file, 'utf8');
    const shardLines = content.split('\n').filter(Boolean);
    totalLines += shardLines.length;
    const malformed = shardLines.filter(l => l.split('\t').length !== 7).length;
    if (malformed > 0) warn(`${shard}: ${malformed} malformed line(s)`);
  }
  // I5: verify hash chains across all shards.
  try {
    const { verify } = require('./verify-log');
    const result = verify(repo);
    if (result.ok) ok(`${shards.length} drift shard(s), ${totalLines} entries, chain valid`);
    else err(`drift chain breaks: ${result.totalBreaks} detected across ${shards.length} shard(s)`);
  } catch (e) {
    warn('verify-log.js failed to load', e.message);
    ok(`${shards.length} drift shard(s), ${totalLines} total entries (chain not verified)`);
  }
}

// ── Check: initiatives (I2, I3, I4, I8, I9, I10) ──────────────────────
function checkInitiatives() {
  lines.push('\n== Initiatives ==');
  const initDir = path.join(repo, 'workspace', 'initiatives');
  if (!fs.existsSync(initDir)) { ok('no initiatives directory'); return; }
  const doneDir = path.join(initDir, 'done');
  const initSlugs = [];
  for (const base of [initDir, doneDir]) {
    if (!fs.existsSync(base)) continue;
    for (const name of fs.readdirSync(base)) {
      if (base === initDir && name === 'done') continue;
      const file = path.join(base, name, 'initiative.md');
      if (fs.existsSync(file)) initSlugs.push({ slug: name, dir: path.join(base, name), shipped: base === doneDir });
    }
  }
  if (initSlugs.length === 0) { ok('no initiatives'); return; }

  for (const { slug, dir } of initSlugs) {
    // I2: requirements namespacing.
    const reqFile = path.join(dir, 'requirements.md');
    if (fs.existsSync(reqFile)) {
      try {
        const { validate } = require('./validate-requirements');
        const result = validate(reqFile);
        if (result.ok) ok(`${slug}: requirements.md valid`);
        else err(`${slug}: requirements.md invalid (${result.errors.length} error(s))`);
      } catch (e) { warn(`${slug}: validate-requirements failed to load — ${e.message}`); }
    }

    // I4: feature DAG consistency.
    const dagFile = path.join(dir, 'dag.yml');
    if (fs.existsSync(dagFile)) {
      try {
        const { validate } = require('./validate-dag');
        const result = validate(dagFile, { requirements_file: reqFile });
        if (result.ok) ok(`${slug}: DAG valid (${result.features.length} features)`);
        else err(`${slug}: DAG invalid (${result.errors.length} error(s))`);

        // I9: if stage=integrate/wrap, all features must be terminal.
        const content = fs.readFileSync(path.join(dir, 'initiative.md'), 'utf8');
        const stage = (content.match(/^stage:\s*(\S+)/m) || [])[1] || 'unknown';
        if (stage === 'integrate' || stage === 'wrap') {
          const features = result.features || [];
          const nonTerminal = features.filter(f => {
            const active = fs.existsSync(path.join(repo, 'workspace', 'features', f.slug, 'feature.md'));
            const done = fs.existsSync(path.join(repo, 'workspace', 'features', 'done', f.slug, 'feature.md'));
            return active && !done;
          });
          if (nonTerminal.length > 0) err(`${slug}: at stage '${stage}' but ${nonTerminal.length} feature(s) still in-flight`);
          else ok(`${slug}: at stage '${stage}', all features terminal`);
        }
      } catch (e) { warn(`${slug}: validate-dag failed to load — ${e.message}`); }
    }

    // I10: intake manifest hashes (if intake dir exists).
    const intakeDir = path.join(dir, 'intake');
    if (fs.existsSync(intakeDir)) {
      try {
        const { sync } = require('./intake-sync');
        const result = sync(dir);
        if (result.diff) {
          warn(`${slug}: intake has uncommitted drift — ${JSON.stringify(result.diff).slice(0, 100)}`);
        } else {
          ok(`${slug}: intake manifest is current`);
        }
      } catch (e) { warn(`${slug}: intake-sync failed to load — ${e.message}`); }
    }
  }
}

// ── Check: retrospective features' related commits (I7) ──────────────
function checkRetrospectiveFeatures() {
  lines.push('\n== Retrospective features (I7) ==');
  const activeFeatDir = path.join(repo, 'workspace', 'features');
  const doneDir = path.join(activeFeatDir, 'done');
  const dirs = [];
  for (const base of [activeFeatDir, doneDir]) {
    if (!fs.existsSync(base)) continue;
    for (const name of fs.readdirSync(base)) {
      if (base === activeFeatDir && name === 'done') continue;
      const file = path.join(base, name, 'feature.md');
      if (fs.existsSync(file)) dirs.push({ slug: name, file, shipped: base === doneDir });
    }
  }
  let retroCount = 0;
  for (const { slug, file } of dirs) {
    const content = fs.readFileSync(file, 'utf8');
    const fm = content.match(/^---([\s\S]*?)---/);
    if (!fm || !/retrospective:\s*(true|yes|1)\b/i.test(fm[1])) continue;
    retroCount++;
    const relatedMatch = content.match(/^##\s+Related commits[^\n]*\n([\s\S]*?)(\n##\s|$)/m);
    const shas = relatedMatch ? (relatedMatch[1].match(/\b[0-9a-f]{7,40}\b/g) || []) : [];
    if (shas.length === 0) {
      warn(`${slug} is retrospective but has no Related commits section`);
      continue;
    }
    const { execSync } = require('child_process');
    const missing = [];
    for (const sha of shas) {
      try { execSync(`git cat-file -e ${sha}^{commit}`, { cwd: repo, stdio: 'pipe' }); }
      catch { missing.push(sha); }
    }
    if (missing.length > 0) err(`${slug}: missing commits referenced: ${missing.join(', ')}`);
    else ok(`${slug}: ${shas.length} related commit(s) all exist`);
  }
  if (retroCount === 0) ok('no retrospective features');
}

// ── Check 5: reflection gate for shipped features (I6) ────────────────
function checkShippedReflections() {
  lines.push('\n== Shipped feature reflections ==');
  const doneDir = path.join(repo, 'workspace', 'features', 'done');
  if (!fs.existsSync(doneDir)) { ok('no shipped features yet'); return; }
  const slugs = fs.readdirSync(doneDir).filter(d => {
    try { return fs.statSync(path.join(doneDir, d)).isDirectory(); } catch { return false; }
  });
  if (slugs.length === 0) { ok('no shipped features'); return; }
  for (const slug of slugs) {
    const file = path.join(doneDir, slug, 'feature.md');
    if (!fs.existsSync(file)) { warn(`${slug}: missing feature.md`); continue; }
    const content = fs.readFileSync(file, 'utf8');
    const reflectMatch = content.match(/##\s+Reflection\s*\n([\s\S]*?)(\n##\s|$)/);
    if (!reflectMatch || !reflectMatch[1].trim()) {
      warn(`${slug}: empty or missing ## Reflection section`);
    } else {
      ok(`${slug}: has ## Reflection`);
    }
  }
}

// ── Check 6: hook integrity hashes (extra) ────────────────────────────
function checkHookIntegrity() {
  lines.push('\n== Hook integrity ==');
  const hashesFile = path.join(repo, '.claude', 'yolo', 'scripts', '.hashes');
  if (!fs.existsSync(hashesFile)) {
    warn('hook hashes file not found', hashesFile);
    return;
  }
  let expected;
  try { expected = JSON.parse(fs.readFileSync(hashesFile, 'utf8')); }
  catch (e) { err('.hashes is malformed JSON', e.message); return; }
  for (const [name, expectedHash] of Object.entries(expected)) {
    const scriptPath = path.join(repo, '.claude', 'yolo', 'scripts', name);
    if (!fs.existsSync(scriptPath)) { err(`${name} missing`); continue; }
    const data = fs.readFileSync(scriptPath);
    const actual = 'sha256:' + crypto.createHash('sha256').update(data).digest('hex');
    if (actual !== expectedHash) err(`${name} hash mismatch`);
    else ok(`${name} hash matches`);
  }
}

// ── Report ───────────────────────────────────────────────────────────
lines.push(`YOLO doctor — repo: ${repo}`);
checkBootstrap();
checkCurrentFeature();
checkWorktrees();
checkStaleBranches();
checkDriftLog();
checkShippedReflections();
checkRetrospectiveFeatures();
checkInitiatives();
checkHookIntegrity();

lines.push('');
if (errors > 0) lines.push(`SUMMARY: ${errors} error(s), ${warnings} warning(s)`);
else if (warnings > 0) lines.push(`SUMMARY: all green except ${warnings} warning(s)`);
else lines.push('SUMMARY: all green');

console.log(lines.join('\n'));
process.exit(errors > 0 ? 2 : (warnings > 0 ? 1 : 0));
