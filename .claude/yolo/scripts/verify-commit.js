#!/usr/bin/env node
'use strict';

const { git, TEST_FILE_RE, countTests, SKIP_PATTERNS, shellEscape } = require('./yolo');

const args = process.argv.slice(2);
const taskId = args[0], filesClaimed = args[1] || '';
let repo = '.', commitHash = '', branch = '', allowTestReduction = false;

for (let i = 2; i < args.length; i++) {
  if (args[i] === '--repo') { repo = args[++i]; continue; }
  if (args[i] === '--commit-hash') { commitHash = args[++i]; continue; }
  if (args[i] === '--branch') { branch = args[++i]; continue; }
  if (args[i] === '--allow-test-reduction') { allowTestReduction = true; continue; }
}

if (!taskId) { process.stderr.write('Usage: verify-commit.js <task-id> <files-changed> [--repo <path>]\n'); process.exit(1); }
if (!/^(task|fix)-\d+$/.test(taskId)) { process.stderr.write(`Error: invalid task ID format: ${taskId}\n`); process.exit(1); }

if (!commitHash) {
  const num = taskId.replace(/^(task|fix)-/, '');
  const branchArg = branch ? ` ${shellEscape(branch)}` : '';
  commitHash = git(`log -1 --format=%H -F --grep=${shellEscape(`[task-${num}]`)}${branchArg}`, repo) ||
               git(`log -1 --format=%H -F --grep=${shellEscape(`[fix-${num}]`)}${branchArg}`, repo);
}
if (!commitHash) { process.stderr.write(`Error: no commit found matching [${taskId}]\n`); process.exit(1); }

const actualFiles = git(`diff-tree --no-commit-id --name-only -r ${commitHash}`, repo).split('\n').filter(Boolean);
const claimedFiles = filesClaimed ? filesClaimed.split(',').map(f => f.trim()).filter(Boolean) : [];
const warnings = [];

if (actualFiles.length === 0) warnings.push(`thin_commit:0 files changed in ${commitHash}`);

const normPath = f => f.replace(/\\/g, '/').replace(/^\.\//, '');
const normActual = actualFiles.map(normPath);
const normClaimed = claimedFiles.map(normPath);
for (const f of normActual) { if (!normClaimed.includes(f)) warnings.push(`unexpected_file:${f}`); }
for (const f of normClaimed) { if (!normActual.includes(f)) warnings.push(`claimed_not_changed:${f}`); }

if (!allowTestReduction) {
  // Detect deleted test files
  const deleted = git(`diff-tree --no-commit-id --name-only --diff-filter=D -r ${commitHash}`, repo)
    .split('\n').filter(f => f && TEST_FILE_RE.test(f));
  for (const f of deleted) warnings.push(`test_file_deleted:${f}`);

  const isRoot = !git(`rev-parse --verify ${commitHash}~1`, repo);
  for (const f of actualFiles) {
    if (!TEST_FILE_RE.test(f)) continue;
    const prev = isRoot ? '' : git(`show ${commitHash}~1:${f}`, repo);
    const curr = git(`show ${commitHash}:${f}`, repo);
    const pc = countTests(prev);
    const cc = countTests(curr);
    if (cc < pc) warnings.push(`test_count_decreased:${f}:${pc}>${cc}`);
    const diff = git(`diff ${commitHash}~1 ${commitHash} -- ${shellEscape(f)}`, repo);
    if (diff.split('\n').filter(l => l.startsWith('+')).some(l => SKIP_PATTERNS.test(l)))
      warnings.push(`skip_marker_added:${f}`);
  }
}

if (warnings.length > 0) {
  const blocking = warnings.filter(w => w.startsWith('test_count_decreased:') || w.startsWith('skip_marker_added:') || w.startsWith('test_file_deleted:'));
  const advisory = warnings.filter(w => !blocking.includes(w));
  process.stderr.write(`verify-commit: ${warnings.length} warning(s) for ${taskId} (${commitHash}):\n`);
  for (const w of warnings) { const [t, ...d] = w.split(':'); process.stderr.write(`  WARNING: ${t} — ${d.join(':')}\n`); }
  if (blocking.length > 0) process.exit(1); // Test integrity issues are blocking
  // File mismatch warnings are advisory — exit 0
}
const advisoryCount = warnings.length - (warnings.filter(w => w.startsWith('test_count_decreased:') || w.startsWith('skip_marker_added:') || w.startsWith('test_file_deleted:')).length);
if (advisoryCount > 0) {
  process.stdout.write(`verify-commit: ${taskId} (${commitHash}) verified — ${actualFiles.length} file(s), ${advisoryCount} advisory warning(s).\n`);
} else {
  process.stdout.write(`verify-commit: ${taskId} (${commitHash}) verified — ${actualFiles.length} file(s), no issues.\n`);
}
