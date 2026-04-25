#!/usr/bin/env node
'use strict';

const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const { git, getActiveFeature, isPathInScope, TEST_FILE_RE, countTests, SKIP_PATTERNS, shellEscape } = require('./yolo');

const args = process.argv.slice(2);
const prefixType = args[0];
if (!prefixType || !['task', 'fix', 'wip', 'revert', 'squash'].includes(prefixType)) {
  process.stderr.write(`Error: prefix type must be task|fix|wip|revert|squash, got '${prefixType || ''}'\n`);
  process.exit(1);
}

let repo = '.', allowTestReduction = false, stageAll = false, jsonOutput = false;
const positional = [];
for (let i = 1; i < args.length; i++) {
  if (args[i] === '--repo') { repo = args[++i]; continue; }
  if (args[i] === '--allow-test-reduction') { allowTestReduction = true; continue; }
  if (args[i] === '--stage') { stageAll = true; continue; }
  if (args[i] === '--json') { jsonOutput = true; continue; }
  positional.push(args[i]);
}

let taskNum, msg, fullPrefix;
if (prefixType === 'task' || prefixType === 'fix') {
  taskNum = positional[0]; msg = positional[1];
  if (!taskNum || !/^\d+$/.test(taskNum)) { process.stderr.write(`Error: ${prefixType} requires a numeric task number\n`); process.exit(1); }
  if (!msg) { process.stderr.write(`Error: ${prefixType} requires a message\n`); process.exit(1); }
  fullPrefix = `[${prefixType}-${taskNum}]`;
} else if (prefixType === 'wip') {
  msg = positional[0] || 'Parking feature'; fullPrefix = '[wip]';
} else if (prefixType === 'revert') {
  msg = positional[0] || 'revert'; fullPrefix = '[revert]';
} else {
  msg = positional[0];
  if (!msg) { process.stderr.write("Error: squash requires a message\n"); process.exit(1); }
  fullPrefix = '[squash]';
}

let commitMsg = `${fullPrefix} ${msg}`;

// Squash guard (fail fast before trailers)
if (prefixType === 'squash') {
  const branch = git('rev-parse --abbrev-ref HEAD', repo);
  const originHead = git('symbolic-ref refs/remotes/origin/HEAD', repo).replace(/^refs\/remotes\/origin\//, '');
  const allowed = new Set(['main', 'master']);
  if (originHead) allowed.add(originHead);
  if (!allowed.has(branch)) {
    process.stderr.write(`Error: squash commits only allowed on default branch (current: ${branch})\n`);
    process.exit(1);
  }
}

// Trailers
const slug = getActiveFeature(repo);
// squash omitted: squash commits run on main where getActiveFeature() returns null, so trailers are never injected
const phaseMap = { task: 'do', fix: 'do', wip: 'wip', revert: 'revert' };
const phase = phaseMap[prefixType] || '';

if (slug && phase) {
  try {
    commitMsg = execFileSync('git', [
      'interpret-trailers', '--if-exists', 'replace',
      '--trailer', `YOLO-Feature: ${slug}`,
      '--trailer', `YOLO-Phase: ${phase}`
    ], { input: commitMsg, cwd: repo, encoding: 'utf8' }).trim();
  } catch {}
}

// Stage all changes including new (untracked) files — execute agents create new files
// that 'git add -u' would miss. Runs via execFileSync (not Bash tool).
if (stageAll) { try { execFileSync('git', ['add', '-A'], { cwd: repo, stdio: 'pipe' }); } catch {} }

// Scope validation: unstage out-of-scope files before committing
if (slug && stageAll) {
  const featureFile = path.join(repo, 'workspace', 'features', slug, 'feature.md');
  if (fs.existsSync(featureFile)) {
    const staged = git('diff --cached --name-only', repo).split('\n').filter(Boolean);
    const outOfScope = staged.filter(f => !isPathInScope(featureFile, f, repo));
    for (const f of outOfScope) {
      try { execFileSync('git', ['reset', 'HEAD', '--', f], { cwd: repo, stdio: 'pipe' }); } catch {}
    }
    if (outOfScope.length > 0) {
      process.stderr.write(`YOLO commit: unstaged ${outOfScope.length} out-of-scope file(s): ${outOfScope.join(', ')}\n`);
    }
  }
}

// Test integrity
const warnings = [];
if ((prefixType === 'task' || prefixType === 'fix') && !allowTestReduction) {
  const deleted = git('diff --cached --name-only --diff-filter=D', repo).split('\n').filter(f => f && TEST_FILE_RE.test(f));
  for (const f of deleted) warnings.push(`test_file_deleted:${f}`);

  const testFiles = git('diff --cached --name-only --diff-filter=ACMR', repo).split('\n').filter(f => f && TEST_FILE_RE.test(f));
  if (testFiles.length > 0) {
    let headTotal = 0, stagedTotal = 0;
    for (const tf of testFiles) {
      const h = git(`show HEAD:${tf}`, repo); const s = git(`show :${tf}`, repo);
      headTotal += countTests(h);
      stagedTotal += countTests(s);
    }
    if (stagedTotal < headTotal) warnings.push(`test_count_decreased:${headTotal}>${stagedTotal}`);
    const diffArgs = testFiles.map(shellEscape).join(' ');
    const diff = git(`diff --cached -- ${diffArgs}`, repo);
    const skipCount = diff.split('\n').filter(l => l.startsWith('+') && SKIP_PATTERNS.test(l)).length;
    if (skipCount > 0) warnings.push(`skip_marker_added:${skipCount} lines`);
  }
}

// Commit
try {
  execFileSync('git', ['commit', '-m', commitMsg], { cwd: repo, stdio: 'pipe', encoding: 'utf8' });
} catch (e) {
  const errMsg = e.stderr || e.message;
  if (jsonOutput) {
    process.stdout.write(JSON.stringify({ committed: false, warnings: [], errors: [{ type: 'commit_failed', detail: errMsg }] }));
  } else {
    process.stderr.write(`Error: git commit failed\n${errMsg}\n`);
  }
  process.exit(1);
}

// Report
if (jsonOutput) {
  const w = warnings.map(w => { const [t, ...d] = w.split(':'); return { type: t, detail: d.join(':') }; });
  process.stdout.write(JSON.stringify({ committed: true, warnings: w, errors: [] }));
} else {
  for (const w of warnings) {
    const [t, ...d] = w.split(':');
    process.stderr.write(`WARNING: ${t} — ${d.join(':')}\n`);
  }
}
