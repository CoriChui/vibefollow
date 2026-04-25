#!/usr/bin/env node
'use strict';

const fs = require('fs');

const args = process.argv.slice(2);
let featureFile = '', noTestSuite = false;
for (const a of args) {
  if (a === '--no-test-suite') { noTestSuite = true; continue; }
  if (a.startsWith('-')) { process.stderr.write(`Unknown option: ${a}\n`); process.exit(1); }
  if (!featureFile) featureFile = a;
  else { process.stderr.write(`Unexpected argument: ${a}\n`); process.exit(1); }
}

if (!featureFile) { process.stderr.write('Usage: validate-plan.js <feature-file> [--no-test-suite]\n'); process.exit(1); }
if (!fs.existsSync(featureFile)) { process.stderr.write(`Error: file not found: ${featureFile}\n`); process.exit(1); }

const content = fs.readFileSync(featureFile, 'utf8');
const tasks = [];
let inPlan = false, currentTask = null;

for (const line of content.split('\n')) {
  if (/^##\s+Plan/.test(line)) { inPlan = true; continue; }
  if (inPlan && /^##\s/.test(line)) break;
  if (!inPlan) continue;

  const taskMatch = line.match(/^(\d+)\.\s+\[([ xX])\]\s+(.*)/);
  if (taskMatch) {
    currentTask = { num: taskMatch[1], desc: taskMatch[3], testAnn: '', filesLine: '' };
    if (/(?:^|[\s(])test:\s*none/i.test(currentTask.desc)) currentTask.testAnn = 'none';
    else if (/test:/i.test(currentTask.desc)) {
      const v = currentTask.desc.replace(/.*test:\s*/i, '');
      currentTask.testAnn = v ? 'yes' : 'empty';
    }
    if (/files:/.test(currentTask.desc)) currentTask.filesLine = currentTask.desc.replace(/.*files:/i, 'files:');
    tasks.push(currentTask);
    continue;
  }

  const subMatch = line.match(/^\s+-\s+(.*)/);
  if (subMatch && currentTask) {
    const sub = subMatch[1];
    if (/^test:\s*none/i.test(sub)) currentTask.testAnn = 'none';
    else if (/^test:/i.test(sub)) {
      const v = sub.replace(/^test:\s*/i, '');
      currentTask.testAnn = v ? 'yes' : 'empty';
    }
    if (/^files:/i.test(sub)) currentTask.filesLine = sub;
  }
}

// ── Parse depends: annotations ──────────────────────────────────────
for (const t of tasks) {
  t.depends = [];
  // depends: is always on a sub-line (  - depends: task-1, task-2)
}
{
  let cur = null;
  let inP = false;
  for (const line of content.split('\n')) {
    if (/^##\s+Plan/.test(line)) { inP = true; continue; }
    if (inP && /^##\s/.test(line)) break;
    if (!inP) continue;
    const tm = line.match(/^(\d+)\.\s+\[([ xX])\]\s+(.*)/);
    if (tm) { cur = tasks.find(t => t.num === tm[1]) || null; continue; }
    const sm = line.match(/^\s+-\s+(.*)/);
    if (sm && cur && /^depends:/i.test(sm[1])) {
      const raw = sm[1].replace(/^depends:\s*/i, '').trim();
      if (raw && !/^none$/i.test(raw)) {
        cur.depends = raw.split(',').map(s => s.trim()).filter(Boolean);
      }
    }
  }
}

const errors = [], warnings = [];

if (!inPlan) errors.push('No ## Plan section found — must have a Plan section with at least 2 tasks');
else if (tasks.length === 0) errors.push('Plan section exists but contains no tasks — must have at least 2 tasks');

if (tasks.length === 1) errors.push('Only 1 task — minimum is 2');
else if (tasks.length > 12) errors.push(`Too many tasks (${tasks.length}) — maximum is 12, split feature into smaller pieces`);

let testNoneCount = 0;
for (const t of tasks) {
  if (t.testAnn === 'none') testNoneCount++;
  if (t.testAnn === 'empty') errors.push(`Task ${t.num}: empty test: annotation — specify a test command or 'test: none (justification)'`);
  if (!t.testAnn) warnings.push(`Task ${t.num}: missing test: annotation`);

  const clean = t.desc.replace(/\([^)]*test:[^)]*\)/g, '').replace(/\([^)]*files:[^)]*\)/g, '')
    .replace(/\btest:\s*\S*/gi, '').replace(/\bfiles:\s*\S+(?:\s*,\s*\S+)*/gi, '');
  if (clean.split(/\s+/).filter(Boolean).length < 20)
    errors.push(`Task ${t.num}: description too short (must be 20+ words)`);

  // Check for directory paths in files: annotations.
  // Note: only trailing-slash detection is reliable statically. Extensionless
  // paths (Makefile, Dockerfile) are valid files, so we can't flag them.
  if (t.filesLine) {
    const filesRaw = t.filesLine.replace(/.*files:\s*/i, '');
    for (const entry of filesRaw.split(',').map(s => s.trim()).filter(Boolean)) {
      if (entry.endsWith('/')) errors.push(`Task ${t.num}: files: entry '${entry}' is a directory path — use file paths only`);
    }
  }
}

// ── Dependency validation ────────────────────────────────────────────
const taskIds = new Set(tasks.map(t => `task-${t.num}`));
for (const t of tasks) {
  for (const dep of t.depends) {
    if (!taskIds.has(dep)) {
      errors.push(`Task ${t.num}: depends on '${dep}' which does not exist in the plan`);
    }
    if (dep === `task-${t.num}`) {
      errors.push(`Task ${t.num}: depends on itself`);
    }
  }
}

// Cycle detection via DFS
if (tasks.length > 0) {
  const adj = {};
  for (const t of tasks) {
    const id = `task-${t.num}`;
    adj[id] = t.depends.filter(d => taskIds.has(d));
  }
  const WHITE = 0, GRAY = 1, BLACK = 2;
  const color = {};
  for (const id of taskIds) color[id] = WHITE;
  let cycleFound = '';

  function dfs(node, path) {
    if (cycleFound) return;
    color[node] = GRAY;
    path.push(node);
    for (const neighbor of (adj[node] || [])) {
      if (color[neighbor] === GRAY) {
        const cycleStart = path.indexOf(neighbor);
        cycleFound = path.slice(cycleStart).concat(neighbor).join(' → ');
        return;
      }
      if (color[neighbor] === WHITE) dfs(neighbor, path);
    }
    path.pop();
    color[node] = BLACK;
  }

  for (const id of taskIds) {
    if (color[id] === WHITE) dfs(id, []);
  }
  if (cycleFound) errors.push(`Dependency cycle detected: ${cycleFound}`);
}

// Count tasks with actual test plans (not 'none', not missing)
const withTests = tasks.filter(t => t.testAnn === 'yes').length;
if (tasks.length > 0 && !noTestSuite && withTests * 2 < tasks.length)
  errors.push(`Too few tasks with test annotations (${withTests} of ${tasks.length}) — TDD requires >=50% of tasks to have test: plans (use --no-test-suite to skip)`);

if (tasks.length > 0 && !noTestSuite && testNoneCount * 2 >= tasks.length)
  errors.push(`Too many tasks with test:none (${testNoneCount} of ${tasks.length}) — TDD requires most tasks to have tests (use --no-test-suite to skip)`);

if (warnings.length > 0) {
  process.stderr.write(`Plan validation warnings (${warnings.length}):\n`);
  for (const w of warnings) process.stderr.write(`  - ${w}\n`);
}

if (errors.length > 0) {
  process.stderr.write(`Plan validation FAILED (${errors.length} error(s)):\n`);
  for (const e of errors) process.stderr.write(`  - ${e}\n`);
  process.exit(1);
}

process.stdout.write(`Plan validation passed: ${tasks.length} task(s), ${testNoneCount} with test:none\n`);
