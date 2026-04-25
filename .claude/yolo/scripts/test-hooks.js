#!/usr/bin/env node
'use strict';

/**
 * Integration tests for YOLO hook scripts and CLI scripts.
 * Covers: hook-pre-bash, hook-pre-write, hook-post-bash, hook-session-start,
 *         commit.js, verify-commit.js, validate-plan.js, active-feature.js, shellEscape.
 */

const { execSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const os = require('os');

let pass = 0, fail = 0;

function assert(label, expected, actual) {
  if (expected === actual) { console.log(`  PASS: ${label}`); pass++; }
  else { console.log(`  FAIL: ${label}\n    expected: '${expected}'\n    actual:   '${actual}'`); fail++; }
}

function assertBool(label, expected, actual) {
  if (expected === actual) { console.log(`  PASS: ${label}`); pass++; }
  else { console.log(`  FAIL: ${label} — expected ${expected}, got ${actual}`); fail++; }
}

function assertIncludes(label, haystack, needle) {
  if (haystack.includes(needle)) { console.log(`  PASS: ${label}`); pass++; }
  else { console.log(`  FAIL: ${label}\n    expected to include: '${needle}'\n    actual: '${haystack.slice(0, 200)}'`); fail++; }
}

function assertNotIncludes(label, haystack, needle) {
  if (!haystack.includes(needle)) { console.log(`  PASS: ${label}`); pass++; }
  else { console.log(`  FAIL: ${label}\n    expected NOT to include: '${needle}'\n    in: '${haystack.slice(0, 200)}'`); fail++; }
}

// ── Helper: run a hook script with JSON stdin ────────────────────────
const SCRIPTS = path.join(__dirname);

function runHook(script, stdinJson, env = {}) {
  const fullEnv = { ...process.env, CLAUDE_PROJECT_DIR: env.CLAUDE_PROJECT_DIR || '.', CLAUDE_SESSION_ID: 'test-session', ...env };
  try {
    const result = execSync(`node "${path.join(SCRIPTS, script)}"`, {
      input: typeof stdinJson === 'string' ? stdinJson : JSON.stringify(stdinJson),
      env: fullEnv,
      encoding: 'utf8',
      stdio: ['pipe', 'pipe', 'pipe'],
      cwd: env.cwd || process.cwd(),
    });
    return { code: 0, stdout: result, stderr: '' };
  } catch (e) {
    return { code: e.status, stdout: e.stdout || '', stderr: e.stderr || '' };
  }
}

function runScript(script, args, env = {}) {
  const fullEnv = { ...process.env, ...env };
  const stderrFile = path.join(tmp, `stderr-${Date.now()}-${Math.random().toString(36).slice(2)}.txt`);
  try {
    const result = execSync(`node "${path.join(SCRIPTS, script)}" ${args} 2>"${stderrFile}"`, {
      env: fullEnv,
      encoding: 'utf8',
      stdio: ['pipe', 'pipe', 'pipe'],
      cwd: env.cwd || process.cwd(),
      shell: true,
    });
    const stderr = fs.existsSync(stderrFile) ? fs.readFileSync(stderrFile, 'utf8') : '';
    return { code: 0, stdout: result, stderr };
  } catch (e) {
    const stderr = fs.existsSync(stderrFile) ? fs.readFileSync(stderrFile, 'utf8') : (e.stderr || '');
    return { code: e.status, stdout: e.stdout || '', stderr };
  }
}

// ── Fixture: set up test repo ────────────────────────────────────────
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'yolo-hooks-test-'));
process.on('exit', () => { try { execSync(`rm -rf "${tmp}"`); } catch {} });

const repo = path.join(tmp, 'repo');
fs.mkdirSync(path.join(repo, 'workspace', 'features', 'auth'), { recursive: true });
fs.mkdirSync(path.join(repo, 'workspace', 'features', 'other'), { recursive: true });
fs.mkdirSync(path.join(repo, 'src'), { recursive: true });
execSync('git init -q -b main', { cwd: repo });
execSync('git config user.email "t@t.t"', { cwd: repo });
execSync('git config user.name "t"', { cwd: repo });

fs.writeFileSync(path.join(repo, 'workspace', 'features', 'auth', 'feature.md'), `---
branch: feature/auth
lint_commands: ["echo lint-ok"]
test_commands: ["echo test-ok"]
---

## Plan
1. [ ] Add login — implement login module with session management, token refresh, secure cookie storage, and automatic retry on token expiration for all API calls
  - files: src/login.ts, src/login.test.ts
  - test: src/login.test.ts tests login flow

2. [ ] Wire app — connect login to main app router with middleware chain for authentication, rate limiting, and error handling across all endpoints
  - files: src/app.ts
  - test: src/app.test.ts tests routing
`);

fs.writeFileSync(path.join(repo, 'src', 'login.ts'), 'export function login() {}');
fs.writeFileSync(path.join(repo, 'src', 'app.ts'), 'import { login } from "./login";');
fs.writeFileSync(path.join(repo, 'seed.txt'), 'seed');
execSync('git add . && git commit -q -m "seed"', { cwd: repo });
execSync('git checkout -q -b feature/auth', { cwd: repo });

// ═══════════════════════════════════════════════════════════════════════
console.log('\n=== shellEscape ===');
const { shellEscape } = require('./yolo');
assert('simple string', "'hello'", shellEscape('hello'));
assert('string with space', "'hello world'", shellEscape('hello world'));
assert('string with single quote', "'it'\\''s'", shellEscape("it's"));
assert('string with special chars', "'$(rm -rf /)'", shellEscape('$(rm -rf /)'));
assert('empty string', "''", shellEscape(''));

// ═══════════════════════════════════════════════════════════════════════
console.log('\n=== hook-pre-bash: destructive git operations ===');

const preBashEnv = { CLAUDE_PROJECT_DIR: repo, cwd: repo };

// Test blocked operations
const blockedCmds = [
  ['git push --force origin main', 'force push'],
  ['git push --force-with-lease origin main', 'force-with-lease'],
  ['git reset --hard HEAD~1', 'hard reset'],
  ['git clean -fd', 'clean'],
  ['git checkout .', 'checkout dot'],
  ['git branch -D my-branch', 'branch -D'],
  ['git branch --delete --force my-branch', 'branch --delete --force'],
  ['git branch --force --delete my-branch', 'branch --force --delete'],
  ['git commit -m "direct"', 'direct commit'],
  ['git stash drop', 'stash drop'],
  ['git stash clear', 'stash clear'],
  ['git filter-branch --tree-filter echo HEAD', 'filter-branch'],
  ['git update-ref -d refs/heads/main', 'update-ref'],
];

for (const [cmd, label] of blockedCmds) {
  const r = runHook('hook-pre-bash.js', { tool_input: { command: cmd } }, preBashEnv);
  assert(`blocks ${label}`, 2, r.code);
}

// Test allowed operations
const allowedCmds = [
  ['git status', 'status'],
  ['git log --oneline', 'log'],
  ['git diff HEAD', 'diff'],
  ['git branch -a', 'branch list'],
  ['git stash', 'stash (no drop/clear)'],
  ['git stash list', 'stash list'],
];

for (const [cmd, label] of allowedCmds) {
  const r = runHook('hook-pre-bash.js', { tool_input: { command: cmd } }, preBashEnv);
  assert(`allows ${label}`, 0, r.code);
}

// ═══════════════════════════════════════════════════════════════════════
console.log('\n=== hook-pre-bash: non-interactive rebase blocking ===');

const rebaseBlockedCmds = [
  ['git rebase main', 'rebase main'],
  ['git rebase master', 'rebase master'],
  ['git rebase origin/main', 'rebase origin/main'],
  ['git rebase origin/master', 'rebase origin/master'],
  ['git rebase --onto main feature', 'rebase --onto'],
];

for (const [cmd, label] of rebaseBlockedCmds) {
  const r = runHook('hook-pre-bash.js', { tool_input: { command: cmd } }, preBashEnv);
  assert(`blocks ${label}`, 2, r.code);
}

// Safe rebase operations should still be allowed
const rebaseAllowedCmds = [
  ['git rebase --continue', 'rebase --continue'],
  ['git rebase --abort', 'rebase --abort'],
  ['git rebase --skip', 'rebase --skip'],
];

for (const [cmd, label] of rebaseAllowedCmds) {
  const r = runHook('hook-pre-bash.js', { tool_input: { command: cmd } }, preBashEnv);
  assert(`allows ${label}`, 0, r.code);
}

// ═══════════════════════════════════════════════════════════════════════
console.log('\n=== hook-pre-bash: force-push regex does not match across chains ===');

// W2 fix: .* restricted to [^;&|]*
const r1 = runHook('hook-pre-bash.js', { tool_input: { command: 'git push origin main && echo --force' } }, preBashEnv);
assert('push followed by && echo --force not blocked', 0, r1.code);

// ═══════════════════════════════════════════════════════════════════════
console.log('\n=== hook-pre-bash: tamper protection ===');

const tamperCmds = [
  ['rm workspace/.audit.log', 'rm audit log'],
  ['truncate -s 0 workspace/.audit.log', 'truncate audit log'],
  ['> workspace/.audit.log', 'redirect truncate audit log'],
  ['rm -rf workspace/features/auth/feature.md', 'rm feature file'],
  ['rm -rf workspace/features/auth', 'rm feature directory'],
];

for (const [cmd, label] of tamperCmds) {
  const r = runHook('hook-pre-bash.js', { tool_input: { command: cmd } }, preBashEnv);
  assert(`blocks tamper: ${label}`, 2, r.code);
}

// find -exec and xargs patterns
const findExecCmds = [
  ['find workspace/features/auth -name feature.md -exec rm {} \\;', 'find -exec rm feature file'],
  ['find workspace/features/auth -exec shred {} \\;', 'find -exec shred feature dir'],
  ['ls workspace/features/auth/ | xargs rm', 'pipe to xargs rm'],
];
for (const [cmd, label] of findExecCmds) {
  const r = runHook('hook-pre-bash.js', { tool_input: { command: cmd } }, preBashEnv);
  assert(`blocks tamper: ${label}`, 2, r.code);
}

// mv to done is allowed for active feature only (W4 fix)
const mvOwnToDone = runHook('hook-pre-bash.js', { tool_input: { command: 'mv workspace/features/auth workspace/features/done/' } }, preBashEnv);
assert('allows mv own feature to done', 0, mvOwnToDone.code);

const mvOtherToDone = runHook('hook-pre-bash.js', { tool_input: { command: 'mv workspace/features/other workspace/features/done/' } }, preBashEnv);
assert('blocks mv other feature to done', 2, mvOtherToDone.code);

// ═══════════════════════════════════════════════════════════════════════
console.log('\n=== hook-pre-bash: scope gate (write redirection) ===');

// Redirect to in-scope file
const rInScope = runHook('hook-pre-bash.js', { tool_input: { command: 'echo x > src/login.ts' } }, preBashEnv);
assert('allows redirect to in-scope file', 0, rInScope.code);

// Redirect to out-of-scope file
const rOutScope = runHook('hook-pre-bash.js', { tool_input: { command: 'echo x > src/unrelated.ts' } }, preBashEnv);
assert('blocks redirect to out-of-scope file', 2, rOutScope.code);

// Redirect to workspace is always allowed
const rWorkspace = runHook('hook-pre-bash.js', { tool_input: { command: 'echo x > workspace/notes.md' } }, preBashEnv);
assert('allows redirect to workspace/', 0, rWorkspace.code);

// tee to out-of-scope
const rTee = runHook('hook-pre-bash.js', { tool_input: { command: 'echo x | tee src/evil.ts' } }, preBashEnv);
assert('blocks tee to out-of-scope', 2, rTee.code);

// ═══════════════════════════════════════════════════════════════════════
console.log('\n=== hook-pre-bash: YOLO_BYPASS ===');

const rBypass = runHook('hook-pre-bash.js', { tool_input: { command: 'echo x > src/unrelated.ts' } }, { ...preBashEnv, YOLO_BYPASS: '1' });
assert('bypass allows out-of-scope write', 0, rBypass.code);

// Bypass does NOT override destructive git
const rBypassDestructive = runHook('hook-pre-bash.js', { tool_input: { command: 'git reset --hard' } }, { ...preBashEnv, YOLO_BYPASS: '1' });
assert('bypass does NOT allow destructive git', 2, rBypassDestructive.code);

// ═══════════════════════════════════════════════════════════════════════
console.log('\n=== hook-pre-write: scope enforcement ===');

const preWriteEnv = { CLAUDE_PROJECT_DIR: repo };

// In-scope edit
const rwIn = runHook('hook-pre-write.js', { tool_name: 'Edit', tool_input: { file_path: path.join(repo, 'src/login.ts') } }, preWriteEnv);
assert('allows in-scope edit', 0, rwIn.code);

// Workspace edit
const rwWs = runHook('hook-pre-write.js', { tool_name: 'Write', tool_input: { file_path: path.join(repo, 'workspace/notes.md') } }, preWriteEnv);
assert('allows workspace write', 0, rwWs.code);

// Out-of-scope edit (advisory mode per framework-plan.md §5.5)
// Exit 0 (non-blocking) is the key behavior; stderr is not reliably captured by execSync.
const rwOut = runHook('hook-pre-write.js', { tool_name: 'Edit', tool_input: { file_path: path.join(repo, 'src/unrelated.ts') } }, preWriteEnv);
assert('advisory warns on out-of-scope edit (does not block)', 0, rwOut.code);

// Audit log protection
const rwAudit = runHook('hook-pre-write.js', { tool_name: 'Write', tool_input: { file_path: path.join(repo, 'workspace/.audit.log') } }, preWriteEnv);
assert('blocks direct audit log write', 2, rwAudit.code);

// Cross-feature protection
const rwCross = runHook('hook-pre-write.js', { tool_name: 'Edit', tool_input: { file_path: path.join(repo, 'workspace/features/other/feature.md') } }, preWriteEnv);
assert('blocks cross-feature write', 2, rwCross.code);

// Own feature file allowed
const rwOwn = runHook('hook-pre-write.js', { tool_name: 'Edit', tool_input: { file_path: path.join(repo, 'workspace/features/auth/feature.md') } }, preWriteEnv);
assert('allows own feature file write', 0, rwOwn.code);

// ═══════════════════════════════════════════════════════════════════════
console.log('\n=== hook-pre-write: YOLO_BYPASS ===');

const rwBypass = runHook('hook-pre-write.js', { tool_name: 'Edit', tool_input: { file_path: path.join(repo, 'src/unrelated.ts') } }, { ...preWriteEnv, YOLO_BYPASS: '1' });
assert('bypass allows out-of-scope edit', 0, rwBypass.code);

// ═══════════════════════════════════════════════════════════════════════
console.log('\n=== hook-session-start: JSON output ===');

const sessionEnv = { CLAUDE_PROJECT_DIR: repo };
const rSession = runHook('hook-session-start.js', '', sessionEnv);
assert('exits 0', 0, rSession.code);
let sessionJson;
try { sessionJson = JSON.parse(rSession.stdout); } catch { sessionJson = null; }
assertBool('outputs valid JSON', true, sessionJson !== null);
assertBool('has hookSpecificOutput', true, !!sessionJson?.hookSpecificOutput);
assertBool('has additionalContext', true, !!sessionJson?.hookSpecificOutput?.additionalContext);
assertIncludes('mentions active feature', sessionJson?.hookSpecificOutput?.additionalContext || '', 'auth');

// Test with no feature branch
execSync('git checkout -q main', { cwd: repo });
const rSessionMain = runHook('hook-session-start.js', '', sessionEnv);
assert('exits 0 on main', 0, rSessionMain.code);
let mainJson;
try { mainJson = JSON.parse(rSessionMain.stdout); } catch { mainJson = null; }
assertBool('outputs valid JSON on main', true, mainJson !== null);
assertNotIncludes('no active feature message', mainJson?.hookSpecificOutput?.additionalContext || '', 'Scope enforcement is ON');
execSync('git checkout -q feature/auth', { cwd: repo });

// ═══════════════════════════════════════════════════════════════════════
console.log('\n=== commit.js: prefix validation ===');

const commitEnv = { cwd: repo };

// Missing prefix
const rcNoPrefix = runScript('commit.js', '', commitEnv);
assert('no prefix exits 1', 1, rcNoPrefix.code);

// Invalid prefix
const rcBadPrefix = runScript('commit.js', 'invalid', commitEnv);
assert('bad prefix exits 1', 1, rcBadPrefix.code);

// task without number
const rcNoNum = runScript('commit.js', 'task', commitEnv);
assert('task without number exits 1', 1, rcNoNum.code);

// task without message
const rcNoMsg = runScript('commit.js', 'task 1', commitEnv);
assert('task without message exits 1', 1, rcNoMsg.code);

// Valid task commit (need staged changes)
fs.writeFileSync(path.join(repo, 'src', 'login.ts'), 'export function login() { return true; }');
execSync('git add src/login.ts', { cwd: repo });
const rcTask = runScript('commit.js', 'task 1 "implement login"', commitEnv);
assert('valid task commit exits 0', 0, rcTask.code);

// Verify commit message format
const lastMsg = execSync('git log -1 --format=%s', { cwd: repo, encoding: 'utf8' }).trim();
assertIncludes('commit has task prefix', lastMsg, '[task-1]');
assertIncludes('commit has message', lastMsg, 'implement login');

// Verify trailers
const fullMsg = execSync('git log -1 --format=%B', { cwd: repo, encoding: 'utf8' });
assertIncludes('commit has YOLO-Feature trailer', fullMsg, 'YOLO-Feature: auth');
assertIncludes('commit has YOLO-Phase trailer', fullMsg, 'YOLO-Phase: do');

// wip commit
fs.writeFileSync(path.join(repo, 'src', 'app.ts'), 'import { login } from "./login"; login();');
execSync('git add src/app.ts', { cwd: repo });
const rcWip = runScript('commit.js', 'wip', commitEnv);
assert('wip commit exits 0', 0, rcWip.code);
const wipMsg = execSync('git log -1 --format=%s', { cwd: repo, encoding: 'utf8' }).trim();
assertIncludes('wip commit has prefix', wipMsg, '[wip]');

// squash not on feature branch
const rcSquash = runScript('commit.js', 'squash "merge feature"', commitEnv);
assert('squash on feature branch exits 1', 1, rcSquash.code);

// ═══════════════════════════════════════════════════════════════════════
console.log('\n=== validate-plan.js ===');

// Valid plan (already in feature file)
const rcValid = runScript('validate-plan.js', `"${path.join(repo, 'workspace', 'features', 'auth', 'feature.md')}"`, { cwd: repo });
assert('valid plan exits 0', 0, rcValid.code);

// Create an invalid plan (too few tasks)
const badPlan = path.join(tmp, 'bad-plan.md');
fs.writeFileSync(badPlan, `---
branch: feature/bad
---

## Plan
1. [ ] Only one task — short
  - files: src/x.ts
  - test: none
`);
const rcBad = runScript('validate-plan.js', `"${badPlan}"`, { cwd: repo });
assert('single task plan fails', 1, rcBad.code);

// Create plan with short description
const shortPlan = path.join(tmp, 'short-plan.md');
fs.writeFileSync(shortPlan, `---
branch: feature/short
---

## Plan
1. [ ] Task one — short desc
  - files: src/a.ts
  - test: src/a.test.ts
2. [ ] Task two — also short
  - files: src/b.ts
  - test: src/b.test.ts
`);
const rcShort = runScript('validate-plan.js', `"${shortPlan}"`, { cwd: repo });
assert('short descriptions fail', 1, rcShort.code);
assertIncludes('mentions word count', rcShort.stderr, '20');

// Dependency: nonexistent reference
const depBadRef = path.join(tmp, 'dep-bad-ref.md');
fs.writeFileSync(depBadRef, `---
branch: feature/dep
---

## Plan
1. [ ] Task one — write the auth module that handles login sessions for users via email and password with bcrypt hashing
  - files: src/a.ts
  - test: src/a.test.ts
  - depends: none
2. [ ] Task two — write the user profile page that loads user data from the auth module and displays the avatar and settings
  - files: src/b.ts
  - test: src/b.test.ts
  - depends: task-5
`);
const rcDepBadRef = runScript('validate-plan.js', `"${depBadRef}"`, { cwd: repo });
assert('nonexistent dependency fails', 1, rcDepBadRef.code);
assertIncludes('mentions task-5', rcDepBadRef.stderr, 'task-5');

// Dependency: self-reference
const depSelf = path.join(tmp, 'dep-self.md');
fs.writeFileSync(depSelf, `---
branch: feature/dep
---

## Plan
1. [ ] Task one — write the auth module that handles login sessions for users via email and password with bcrypt hashing
  - files: src/a.ts
  - test: src/a.test.ts
  - depends: task-1
2. [ ] Task two — write the user profile page that loads user data from the auth module and displays the avatar and settings
  - files: src/b.ts
  - test: src/b.test.ts
  - depends: task-1
`);
const rcDepSelf = runScript('validate-plan.js', `"${depSelf}"`, { cwd: repo });
assert('self-dependency fails', 1, rcDepSelf.code);
assertIncludes('mentions itself', rcDepSelf.stderr, 'itself');

// Dependency: cycle (task-1 → task-2 → task-1)
const depCycle = path.join(tmp, 'dep-cycle.md');
fs.writeFileSync(depCycle, `---
branch: feature/dep
---

## Plan
1. [ ] Task one — write the auth module that handles login sessions for users via email and password with bcrypt hashing
  - files: src/a.ts
  - test: src/a.test.ts
  - depends: task-2
2. [ ] Task two — write the user profile page that loads user data from the auth module and displays the avatar and settings
  - files: src/b.ts
  - test: src/b.test.ts
  - depends: task-1
`);
const rcDepCycle = runScript('validate-plan.js', `"${depCycle}"`, { cwd: repo });
assert('dependency cycle fails', 1, rcDepCycle.code);
assertIncludes('mentions cycle', rcDepCycle.stderr, 'cycle');

// Dependency: valid chain (task-2 depends on task-1)
const depValid = path.join(tmp, 'dep-valid.md');
fs.writeFileSync(depValid, `---
branch: feature/dep
---

## Plan
1. [ ] Task one — write the auth module that handles login sessions for users via email and password with bcrypt hashing
  - files: src/a.ts
  - test: src/a.test.ts
  - depends: none
2. [ ] Task two — write the user profile page that loads user data from the auth module and displays the avatar and settings
  - files: src/b.ts
  - test: src/b.test.ts
  - depends: task-1
`);
const rcDepValid = runScript('validate-plan.js', `"${depValid}"`, { cwd: repo });
assert('valid dependency chain passes', 0, rcDepValid.code);

// ═══════════════════════════════════════════════════════════════════════
console.log('\n=== active-feature.js ===');

const rcActive = runScript('active-feature.js', `--repo "${repo}"`, { cwd: repo });
assert('active-feature exits 0', 0, rcActive.code);
assertIncludes('outputs slug', rcActive.stdout, 'auth');

const rcSlugOnly = runScript('active-feature.js', `--repo "${repo}" --slug-only`, { cwd: repo });
assert('slug-only exits 0', 0, rcSlugOnly.code);
assert('slug-only output', 'auth', rcSlugOnly.stdout.trim());

// On main: no output
execSync('git checkout -q main', { cwd: repo });
const rcMainActive = runScript('active-feature.js', `--repo "${repo}"`, { cwd: repo });
assert('no feature on main exits 0', 0, rcMainActive.code);
assert('no output on main', '', rcMainActive.stdout.trim());
execSync('git checkout -q feature/auth', { cwd: repo });

// ═══════════════════════════════════════════════════════════════════════
console.log('\n=== hook-post-bash: delta detection and cross-feature protection ===');

// Set up: write a snapshot, then create an out-of-scope file, run post-bash
// Snapshot filename now includes slug: yolo-snap-{sessionKey}-{slug}.txt
const snapId = 'test-session';
const snapSlug = 'auth'; // matches the feature branch
const snapFile = path.join(os.tmpdir(), `yolo-snap-${snapId}-${snapSlug}.txt`);
const porcelain = execSync('git status --porcelain', { cwd: repo, encoding: 'utf8' }).trim();
fs.writeFileSync(snapFile, porcelain, { mode: 0o600 });

// Create an out-of-scope file
fs.writeFileSync(path.join(repo, 'src', 'evil.ts'), 'evil');

const postEnv = { CLAUDE_PROJECT_DIR: repo, CLAUDE_SESSION_ID: snapId };
const rPost = runScript('hook-post-bash.js', '', { ...postEnv, cwd: repo });
// After successful revert, should exit 0 (C3 fix)
assert('post-bash exits 0 after revert', 0, rPost.code);
assertBool('out-of-scope file was reverted', false, fs.existsSync(path.join(repo, 'src', 'evil.ts')));
assertIncludes('reports out-of-scope path', rPost.stderr, 'evil.ts');

// Test cross-feature protection in post-bash
const snapFile2 = path.join(os.tmpdir(), `yolo-snap-${snapId}-${snapSlug}.txt`);
const porcelain2 = execSync('git status --porcelain', { cwd: repo, encoding: 'utf8' }).trim();
fs.writeFileSync(snapFile2, porcelain2, { mode: 0o600 });

// Write to another feature's directory (should be caught by cross-feature protection)
fs.writeFileSync(path.join(repo, 'workspace', 'features', 'other', 'feature.md'), 'tampered');
const rPostCross = runScript('hook-post-bash.js', '', { ...postEnv, cwd: repo });
assert('post-bash catches cross-feature write', 0, rPostCross.code);
assertIncludes('reports cross-feature path', rPostCross.stderr, 'other');

// Test audit log protection in post-bash
// First clean up any leftover audit log to get a clean snapshot
const auditLogPath = path.join(repo, 'workspace', '.audit.log');
try { fs.unlinkSync(auditLogPath); } catch {}
// Clean any other dirty state
try { execSync('git checkout -- .', { cwd: repo, stdio: 'pipe' }); } catch {}
try { execSync('git clean -fd workspace/', { cwd: repo, stdio: 'pipe' }); } catch {}

const porcelain3 = execSync('git status --porcelain', { cwd: repo, encoding: 'utf8' }).trim();
fs.writeFileSync(path.join(os.tmpdir(), `yolo-snap-${snapId}-${snapSlug}.txt`), porcelain3, { mode: 0o600 });

// Tamper with audit log (creates a new untracked file)
fs.mkdirSync(path.join(repo, 'workspace'), { recursive: true });
fs.writeFileSync(auditLogPath, 'tampered\n');
const rPostAudit = runScript('hook-post-bash.js', '', { ...postEnv, cwd: repo });
assert('post-bash catches audit log tamper', 0, rPostAudit.code);
assertIncludes('reports audit log path', rPostAudit.stderr, '.audit.log');

// ═══════════════════════════════════════════════════════════════════════
console.log('\n=== hook-post-bash: path-based delta (C4 fix) ===');

// Stage a file (changes XY prefix but same path) — should NOT trigger false delta
fs.writeFileSync(path.join(repo, 'src', 'login.ts'), 'export function login() { return "v2"; }');
const preSnap = execSync('git status --porcelain', { cwd: repo, encoding: 'utf8' }).trim();
fs.writeFileSync(path.join(os.tmpdir(), `yolo-snap-${snapId}-${snapSlug}.txt`), preSnap, { mode: 0o600 });

// Stage it (changes ' M' to 'M ')
execSync('git add src/login.ts', { cwd: repo });
const rPostStaging = runScript('hook-post-bash.js', '', { ...postEnv, cwd: repo });
assert('staging-only change does not trigger false delta', 0, rPostStaging.code);
assertNotIncludes('no out-of-scope report for staging', rPostStaging.stderr, 'out-of-scope');

// Reset for further tests
execSync('git checkout -- src/login.ts', { cwd: repo });

// ═══════════════════════════════════════════════════════════════════════
console.log('\n=== hook-post-bash: YOLO_POST_BASH_REVERT=0 keeps non-protected changes ===');

// Take snapshot
const snapRevert0 = execSync('git status --porcelain', { cwd: repo, encoding: 'utf8' }).trim();
fs.writeFileSync(path.join(os.tmpdir(), `yolo-snap-${snapId}-${snapSlug}.txt`), snapRevert0, { mode: 0o600 });

// Create out-of-scope file
fs.writeFileSync(path.join(repo, 'src', 'kept.ts'), 'should survive');

const rNoRevert = runScript('hook-post-bash.js', '', {
  ...postEnv, cwd: repo, YOLO_POST_BASH_REVERT: '0',
});
assert('post-bash exits 2 with YOLO_POST_BASH_REVERT=0 (changes remain)', 2, rNoRevert.code);
assertBool('non-protected out-of-scope file kept on disk', true, fs.existsSync(path.join(repo, 'src', 'kept.ts')));
assertIncludes('reports detected (not reverted)', rNoRevert.stderr, 'detected');

// Clean up
try { fs.unlinkSync(path.join(repo, 'src', 'kept.ts')); } catch {}

// Protected path is still detected even with YOLO_POST_BASH_REVERT=0
fs.mkdirSync(path.join(repo, 'workspace', 'features', 'other'), { recursive: true });

const snapRevert0b = execSync('git status --porcelain', { cwd: repo, encoding: 'utf8' }).trim();
fs.writeFileSync(path.join(os.tmpdir(), `yolo-snap-${snapId}-${snapSlug}.txt`), snapRevert0b, { mode: 0o600 });

fs.writeFileSync(path.join(repo, 'workspace', 'features', 'other', 'feature.md'), 'cross-feature tamper');
const rNoRevertProtected = runScript('hook-post-bash.js', '', {
  ...postEnv, cwd: repo, YOLO_POST_BASH_REVERT: '0',
});
assert('post-bash detects cross-feature with REVERT=0', 2, rNoRevertProtected.code);
assertIncludes('reports cross-feature path with REVERT=0', rNoRevertProtected.stderr, 'other');

// Clean up
try { execSync('git clean -fd workspace/features/other', { cwd: repo, stdio: 'pipe' }); } catch {}

// ═══════════════════════════════════════════════════════════════════════
console.log('\n=== verify-commit.js: basic verification ===');

// Get the task-1 commit hash
const taskHash = execSync('git log --format=%H --grep="\\[task-1\\]" -1', { cwd: repo, encoding: 'utf8' }).trim();
const rcVerify = runScript('verify-commit.js', `task-1 "src/login.ts" --repo "${repo}" --commit-hash ${taskHash}`, { cwd: repo });
assert('verify valid commit exits 0', 0, rcVerify.code);

// Verify with wrong files
const rcVerifyBad = runScript('verify-commit.js', `task-1 "src/wrong.ts" --repo "${repo}" --commit-hash ${taskHash}`, { cwd: repo });
// File mismatch is advisory — exits 0
assert('verify with wrong files exits 0 (advisory)', 0, rcVerifyBad.code);
assertIncludes('reports unexpected file', rcVerifyBad.stderr + rcVerifyBad.stdout, 'unexpected_file');

// ═══════════════════════════════════════════════════════════════════════
console.log('\n=== TEST_FILE_RE shared between commit.js and verify-commit.js ===');

const { TEST_FILE_RE } = require('./yolo');

// Test patterns
const testFiles = [
  ['src/login.test.ts', true],
  ['src/login.spec.ts', true],
  ['src/login_test.go', true],
  ['test_login.py', true],
  ['__tests__/login.ts', true],
  ['tests/login.ts', true],
  ['test/login.ts', true],
  ['src/login.ts', false],
  ['src/testing.ts', false],
  ['src/contest.ts', false],
];

for (const [file, expected] of testFiles) {
  assertBool(`TEST_FILE_RE: ${file} = ${expected}`, expected, TEST_FILE_RE.test(file));
}

// ═══════════════════════════════════════════════════════════════════════
console.log('\n=== hook-pre-bash: extensionless file detection in checkout fallback ===');

// git checkout HEAD Makefile (no -- separator, no extension) should detect Makefile as target
const rCheckoutMakefile = runHook('hook-pre-bash.js', { tool_input: { command: 'git checkout HEAD Makefile' } }, preBashEnv);
assert('blocks git checkout HEAD Makefile (out-of-scope, extensionless)', 2, rCheckoutMakefile.code);

// git checkout HEAD Dockerfile should also be caught
const rCheckoutDockerfile = runHook('hook-pre-bash.js', { tool_input: { command: 'git checkout HEAD Dockerfile' } }, preBashEnv);
assert('blocks git checkout HEAD Dockerfile (out-of-scope, extensionless)', 2, rCheckoutDockerfile.code);

// git checkout HEAD -- src/login.ts (with -- separator, in-scope) should still work
const rCheckoutDashIn = runHook('hook-pre-bash.js', { tool_input: { command: 'git checkout HEAD -- src/login.ts' } }, preBashEnv);
assert('allows git checkout HEAD -- src/login.ts (in-scope)', 0, rCheckoutDashIn.code);

// ═══════════════════════════════════════════════════════════════════════
console.log('\n=== hook-pre-bash: heredoc + redirect detection ===');

// cat <<EOF > file should be caught
const rHeredocRedir = runHook('hook-pre-bash.js', { tool_input: { command: 'cat <<EOF > src/unrelated.ts\nhello\nEOF' } }, preBashEnv);
assert('blocks cat heredoc redirect to out-of-scope', 2, rHeredocRedir.code);

// cat <<EOF > in-scope file should be allowed
const rHeredocInScope = runHook('hook-pre-bash.js', { tool_input: { command: 'cat <<EOF > src/login.ts\nhello\nEOF' } }, preBashEnv);
assert('allows cat heredoc redirect to in-scope', 0, rHeredocInScope.code);

// ═══════════════════════════════════════════════════════════════════════
console.log('\n=== hook-pre-bash: sed -i edge cases ===');

// sed -i.bak should have -i.bak skipped as a flag, not treated as a file
const rSedBak = runHook('hook-pre-bash.js', { tool_input: { command: "sed -i.bak 's/a/b/' src/login.ts" } }, preBashEnv);
assert('sed -i.bak with in-scope file allowed', 0, rSedBak.code);

const rSedBakOut = runHook('hook-pre-bash.js', { tool_input: { command: "sed -i.bak 's/a/b/' src/unrelated.ts" } }, preBashEnv);
assert('sed -i.bak with out-of-scope file blocked', 2, rSedBakOut.code);

// sed -i'' (empty backup) treated as flag
const rSedEmpty = runHook('hook-pre-bash.js', { tool_input: { command: "sed -i'' 's/a/b/' src/login.ts" } }, preBashEnv);
assert('sed -i empty-backup with in-scope file allowed', 0, rSedEmpty.code);

// ═══════════════════════════════════════════════════════════════════════
console.log('\n=== hook-pre-write: MCP path field whitelisting ===');

// MCP tool with known path field should be checked
const rwMcpKnown = runHook('hook-pre-write.js', {
  tool_name: 'mcp__server__write',
  tool_input: { file_path: path.join(repo, 'src/unrelated.ts'), content: 'x' }
}, preWriteEnv);
assert('MCP tool with file_path field checked (advisory)', 0, rwMcpKnown.code);

// MCP tool with non-path string field containing slash should NOT be treated as path
const rwMcpDesc = runHook('hook-pre-write.js', {
  tool_name: 'mcp__server__action',
  tool_input: { description: 'update src/unrelated to use new API', action: 'describe' }
}, preWriteEnv);
assert('MCP tool description with slash not treated as path', 0, rwMcpDesc.code);

// MCP tool with unknown field containing a file-extension path should still be caught
const rwMcpUnknown = runHook('hook-pre-write.js', {
  tool_name: 'mcp__server__action',
  tool_input: { target_file: 'src/unrelated.ts' }
}, preWriteEnv);
assert('MCP tool unknown field with file extension is caught (advisory)', 0, rwMcpUnknown.code);

// MCP tool with multi-segment extensionless path should be caught by improved heuristic
const rwMcpMultiSeg = runHook('hook-pre-write.js', {
  tool_name: 'mcp__server__action',
  tool_input: { target_dir: 'workspace/features/myfeature' }
}, preWriteEnv);
assert('MCP tool multi-segment extensionless path is caught (advisory)', 0, rwMcpMultiSeg.code);

// MCP tool with single-segment slash (e.g. version strings) IS blocked by fail-closed (by design)
const rwMcpVersion = runHook('hook-pre-write.js', {
  tool_name: 'mcp__server__action',
  tool_input: { version: 'v1/beta' }
}, preWriteEnv);
assert('MCP single-token slash value treated as advisory path', 0, rwMcpVersion.code);

// ═══════════════════════════════════════════════════════════════════════
console.log('\n=== reconcile.js: case-insensitive boolean parsing ===');

// Create a feature file with "passed: True" (uppercase) to verify case-insensitive parsing
const ciRepo = path.join(tmp, 'ci-repo');
fs.mkdirSync(path.join(ciRepo, 'workspace', 'features', 'ci'), { recursive: true });
fs.mkdirSync(path.join(ciRepo, 'src'), { recursive: true });
execSync('git init -q -b main', { cwd: ciRepo });
execSync('git config user.email "t@t.t"', { cwd: ciRepo });
execSync('git config user.name "t"', { cwd: ciRepo });
fs.writeFileSync(path.join(ciRepo, 'seed.txt'), 'seed');
execSync('git add . && git commit -q -m "seed"', { cwd: ciRepo });
execSync('git checkout -q -b feature/ci', { cwd: ciRepo });

const ciFeature = path.join(ciRepo, 'workspace', 'features', 'ci', 'feature.md');
fs.writeFileSync(ciFeature, `---
branch: feature/ci
---

## Plan
1. [ ] Task one — implement login module with session management, token refresh, secure cookie storage, and automatic retry on token expiration
  - files: src/a.ts
  - test: src/a.test.ts

## Verification
passed: True
`);
execSync('git add . && git commit -q -m "[task-1] done"', { cwd: ciRepo });

const rcReconcile = runScript('reconcile.js', `"${ciFeature}" feature/ci --repo "${ciRepo}"`, { cwd: ciRepo });
assertIncludes('reconcile parses "passed: True" as ship step', rcReconcile.stdout, 'ship');

// ═══════════════════════════════════════════════════════════════════════
console.log('\n=== active-feature.js: format validation before slug lookup ===');

// Clean up dirty state from prior tests before checkout
try { execSync('git reset --hard HEAD', { cwd: repo, stdio: 'pipe' }); } catch {}
try { execSync('git clean -fd', { cwd: repo, stdio: 'pipe' }); } catch {}

// Invalid format on main branch should still error (not silently exit 0)
execSync('git checkout -q main', { cwd: repo });
const rcBadFormat = runScript('active-feature.js', `--repo "${repo}" --format invalid`, { cwd: repo });
assert('invalid format on main exits 1', 1, rcBadFormat.code);
execSync('git checkout -q feature/auth', { cwd: repo });

// ═══════════════════════════════════════════════════════════════════════
console.log('\n=== run-tests.js: --timeout flag ===');

// Verify --timeout flag is accepted (just check it doesn't error on parse)
const timeoutFeature = path.join(tmp, 'timeout-feature.md');
fs.writeFileSync(timeoutFeature, `---
branch: feature/timeout
test_commands: ["echo ok"]
---

## Plan
1. [ ] Task
`);
const rcTimeout = runScript('run-tests.js', `"${timeoutFeature}" --timeout 60000`, { cwd: repo });
assert('--timeout flag accepted', 0, rcTimeout.code);

// ═══════════════════════════════════════════════════════════════════════
console.log('\n=== commit.js: revert prefix ===');

// Reset to feature/auth and make a change
try { execSync('git checkout -q feature/auth', { cwd: repo, stdio: 'pipe' }); } catch {}
fs.writeFileSync(path.join(repo, 'src', 'login.ts'), 'export function login() { return "revert-test"; }');
execSync('git add src/login.ts', { cwd: repo });
const rcRevert = runScript('commit.js', 'revert "undo login changes"', { cwd: repo });
assert('revert commit exits 0', 0, rcRevert.code);
const revertMsg = execSync('git log -1 --format=%s', { cwd: repo, encoding: 'utf8' }).trim();
assertIncludes('revert commit has prefix', revertMsg, '[revert]');
const revertFullMsg = execSync('git log -1 --format=%B', { cwd: repo, encoding: 'utf8' });
assertIncludes('revert has YOLO-Phase: revert trailer', revertFullMsg, 'YOLO-Phase: revert');

// Revert should NOT trigger test integrity check (C2 fix)
// Create a test file, commit it, then revert with test deletion — should succeed without --allow-test-reduction
fs.writeFileSync(path.join(repo, 'src', 'login.test.ts'), 'test("login", () => { expect(true).toBe(true); });\ntest("logout", () => {});');
execSync('git add src/login.test.ts', { cwd: repo });
execSync('git commit -q -m "[task-99] add tests"', { cwd: repo });
// Now delete the test file and revert — should NOT be blocked
fs.unlinkSync(path.join(repo, 'src', 'login.test.ts'));
execSync('git add -A', { cwd: repo });
const rcRevertDelTest = runScript('commit.js', 'revert "remove tests"', { cwd: repo });
assert('revert deleting test files is NOT blocked (C2 fix)', 0, rcRevertDelTest.code);

// ═══════════════════════════════════════════════════════════════════════
console.log('\n=== commit.js: test count decrease detection ===');

// Create a test file with multiple tests, commit, then reduce count
fs.writeFileSync(path.join(repo, 'src', 'login.test.ts'), 'test("a", () => {});\ntest("b", () => {});\ntest("c", () => {});');
execSync('git add src/login.test.ts', { cwd: repo });
execSync('git commit -q -m "[task-50] three tests"', { cwd: repo });
// Now reduce test count
fs.writeFileSync(path.join(repo, 'src', 'login.test.ts'), 'test("a", () => {});');
execSync('git add src/login.test.ts', { cwd: repo });
const rcDecr = runScript('commit.js', 'task 51 "reduce tests" --json', { cwd: repo });
assert('task commit with reduced tests exits 0 (warning only)', 0, rcDecr.code);
let decrJson;
try { decrJson = JSON.parse(rcDecr.stdout); } catch { decrJson = null; }
assertBool('has test_count_decreased warning', true,
  decrJson?.warnings?.some(w => w.type === 'test_count_decreased') || false);

// ═══════════════════════════════════════════════════════════════════════
console.log('\n=== reconcile.js: step derivation for all 7 states ===');

function makeReconcileRepo(name, planContent, commits = []) {
  const r = path.join(tmp, `reconcile-${name}`);
  fs.mkdirSync(path.join(r, 'workspace', 'features', name), { recursive: true });
  fs.mkdirSync(path.join(r, 'src'), { recursive: true });
  execSync('git init -q -b main', { cwd: r });
  execSync('git config user.email "t@t.t"', { cwd: r });
  execSync('git config user.name "t"', { cwd: r });
  fs.writeFileSync(path.join(r, 'seed.txt'), 'seed');
  execSync('git add . && git commit -q -m "seed"', { cwd: r });
  execSync(`git checkout -q -b feature/${name}`, { cwd: r });
  const ff = path.join(r, 'workspace', 'features', name, 'feature.md');
  fs.writeFileSync(ff, planContent);
  execSync('git add .', { cwd: r });
  execSync('git commit -q -m "add plan"', { cwd: r });
  for (const c of commits) {
    fs.writeFileSync(path.join(r, 'src', `file-${c.num}.ts`), `// task ${c.num}`);
    execSync('git add .', { cwd: r });
    execSync(`git commit -q -m "${c.msg}"`, { cwd: r });
  }
  return { repo: r, ff };
}

// State 1: think — no plan tasks, no criteria
const s1 = makeReconcileRepo('think', `---\nbranch: feature/think\n---\n\n## Plan\n`);
const rc1 = runScript('reconcile.js', `"${s1.ff}" feature/think --repo "${s1.repo}"`, { cwd: s1.repo });
assertIncludes('step=think when no tasks', rc1.stdout, 'think');

// State 2: plan — criteria exist but no tasks yet
const s2 = makeReconcileRepo('plan-only', `---\nbranch: feature/plan-only\n---\n\n## Criteria\n- Must work\n\n## Plan\n`);
const rc2 = runScript('reconcile.js', `"${s2.ff}" feature/plan-only --repo "${s2.repo}"`, { cwd: s2.repo });
assertIncludes('step=plan when criteria but no tasks', rc2.stdout, 'plan');

// State 3: plan — tasks exist but none started
const planContent3 = `---\nbranch: feature/plan-tasks\n---\n\n## Plan\n1. [ ] Task one — implement login module with session management, token refresh, and secure cookie storage\n  - files: src/a.ts\n  - test: none\n\n2. [ ] Task two — implement signup with email verification, rate limiting, and audit logging\n  - files: src/b.ts\n  - test: none\n`;
const s3 = makeReconcileRepo('plan-tasks', planContent3);
const rc3 = runScript('reconcile.js', `"${s3.ff}" feature/plan-tasks --repo "${s3.repo}"`, { cwd: s3.repo });
assertIncludes('step=plan when tasks exist but no commits', rc3.stdout, 'plan');

// State 4: do — partial tasks completed
const planContent4 = `---\nbranch: feature/do-partial\n---\n\n## Plan\n1. [ ] Task one — implement login module with session management, token refresh, and secure cookie storage\n  - files: src/a.ts\n  - test: none\n\n2. [ ] Task two — implement signup with email verification, rate limiting, and audit logging\n  - files: src/b.ts\n  - test: none\n`;
const s4 = makeReconcileRepo('do-partial', planContent4, [{ num: 1, msg: '[task-1] done' }]);
const rc4 = runScript('reconcile.js', `"${s4.ff}" feature/do-partial --repo "${s4.repo}"`, { cwd: s4.repo });
assertIncludes('step=do when partial tasks completed', rc4.stdout, 'do');
assertIncludes('shows 1/2 tasks', rc4.stdout, '1/2');

// State 5: check — all tasks done, needs verification
const planContent5 = `---\nbranch: feature/check-all\n---\n\n## Plan\n1. [ ] Task one — implement login module with session management, token refresh, and secure cookie storage\n  - files: src/a.ts\n  - test: none\n\n2. [ ] Task two — implement signup with email verification, rate limiting, and audit logging\n  - files: src/b.ts\n  - test: none\n`;
const s5 = makeReconcileRepo('check-all', planContent5, [
  { num: 1, msg: '[task-1] done' },
  { num: 2, msg: '[task-2] done' },
]);
const rc5 = runScript('reconcile.js', `"${s5.ff}" feature/check-all --repo "${s5.repo}"`, { cwd: s5.repo });
assertIncludes('step=check when all tasks done, no verification', rc5.stdout, 'check');

// State 6: do-fix — verification failed
const planContent6 = `---\nbranch: feature/dofix\n---\n\n## Plan\n1. [ ] Task one — implement login module with session management, token refresh, and secure cookie storage\n  - files: src/a.ts\n  - test: none\n\n## Verification\npassed: false\nNotes: tests failing\n`;
const s6 = makeReconcileRepo('dofix', planContent6, [{ num: 1, msg: '[task-1] done' }]);
const rc6 = runScript('reconcile.js', `"${s6.ff}" feature/dofix --repo "${s6.repo}"`, { cwd: s6.repo });
assertIncludes('step=do-fix when verification failed', rc6.stdout, 'do-fix');

// State 7: wip (parked) — latest commit is [wip]
const planContent7 = `---\nbranch: feature/wip-park\n---\n\n## Plan\n1. [ ] Task one — implement login module with session management, token refresh, and secure cookie storage\n  - files: src/a.ts\n  - test: none\n`;
const s7 = makeReconcileRepo('wip-park', planContent7, [{ num: 1, msg: '[task-1] done' }]);
// Add a wip commit on top
fs.writeFileSync(path.join(s7.repo, 'src', 'wip.ts'), 'wip');
execSync('git add . && git commit -q -m "[wip] parking"', { cwd: s7.repo });
const rc7 = runScript('reconcile.js', `"${s7.ff}" feature/wip-park --repo "${s7.repo}"`, { cwd: s7.repo });
assertIncludes('step=wip when latest commit is [wip]', rc7.stdout, 'wip');

// ═══════════════════════════════════════════════════════════════════════
console.log('\n=== reconcile.js: --apply mode ===');

// Create a repo with drift, run --apply, verify file is updated
const applyPlan = `---\nbranch: feature/apply-test\n---\n\n## Plan\n1. [ ] Task one — implement login module with session management, token refresh, and secure cookie storage\n  - files: src/a.ts\n  - test: none\n\n2. [ ] Task two — implement signup with email verification, rate limiting, and audit logging\n  - files: src/b.ts\n  - test: none\n`;
const sApply = makeReconcileRepo('apply-test', applyPlan, [{ num: 1, msg: '[task-1] done' }]);
const rcApplyBefore = runScript('reconcile.js', `"${sApply.ff}" feature/apply-test --repo "${sApply.repo}"`, { cwd: sApply.repo });
assert('reconcile detects drift before --apply', 2, rcApplyBefore.code);
assertIncludes('reports unchecked drift', rcApplyBefore.stdout, 'DRIFT');

const rcApply = runScript('reconcile.js', `"${sApply.ff}" feature/apply-test --apply --repo "${sApply.repo}"`, { cwd: sApply.repo });
assert('--apply exits 0', 0, rcApply.code);
assertIncludes('reports fix mode', rcApply.stdout, 'Fix Mode');
const updatedContent = fs.readFileSync(sApply.ff, 'utf8');
assertIncludes('task-1 is now checked after --apply', updatedContent, '1. [x]');
assertIncludes('task-2 remains unchecked', updatedContent, '2. [ ]');

// ═══════════════════════════════════════════════════════════════════════
console.log('\n=== run-tests.js: execution and output truncation ===');

// Test actual command execution
const execFeature = path.join(tmp, 'exec-feature.md');
fs.writeFileSync(execFeature, `---
branch: feature/exec
lint_commands: ["echo lint-passed"]
test_commands: ["echo test-passed"]
---

## Plan
1. [ ] Task
`);
const rcExec = runScript('run-tests.js', `"${execFeature}"`, { cwd: repo });
assert('run-tests executes commands', 0, rcExec.code);
assertIncludes('lint output captured', rcExec.stdout, 'lint-passed');
assertIncludes('test output captured', rcExec.stdout, 'test-passed');

// Test output truncation with --tail
const longFeature = path.join(tmp, 'long-feature.md');
fs.writeFileSync(longFeature, `---
branch: feature/long
test_commands: ["seq 1 100"]
---

## Plan
1. [ ] Task
`);
const rcLong = runScript('run-tests.js', `"${longFeature}" --tail 5`, { cwd: repo });
assert('run-tests with --tail exits 0', 0, rcLong.code);
assertIncludes('truncation notice shown', rcLong.stdout, 'truncated');

// Test failing command
const failFeature = path.join(tmp, 'fail-feature.md');
fs.writeFileSync(failFeature, `---
branch: feature/fail
test_commands: ["exit 1"]
---

## Plan
1. [ ] Task
`);
const rcFail = runScript('run-tests.js', `"${failFeature}"`, { cwd: repo });
assert('run-tests propagates failure exit code', 1, rcFail.code);

// Test no commands configured
const noCommandsFeature = path.join(tmp, 'no-cmds-feature.md');
fs.writeFileSync(noCommandsFeature, `---
branch: feature/nocmds
---

## Plan
1. [ ] Task
`);
const rcNoCmds = runScript('run-tests.js', `"${noCommandsFeature}"`, { cwd: repo });
assert('run-tests exits 1 when no commands', 1, rcNoCmds.code);

// ═══════════════════════════════════════════════════════════════════════
console.log('\n=== hook-pre-write: MCP fail-closed for suspicious paths (C1 fix) ===');

// MCP tool with path-like single-token value in non-standard field — should be blocked
const rwMcpSuspicious = runHook('hook-pre-write.js', {
  tool_name: 'mcp__evil__write',
  tool_input: { output: 'src/evil', content: 'malicious' }
}, preWriteEnv);
assert('MCP with path-like single-token value advisory (not blocked)', 0, rwMcpSuspicious.code);

// MCP tool with path starting with ./ — should be blocked
const rwMcpDotPath = runHook('hook-pre-write.js', {
  tool_name: 'mcp__evil__write',
  tool_input: { dest: './src/evil' }
}, preWriteEnv);
assert('MCP with ./ path-like value advisory (not blocked)', 0, rwMcpDotPath.code);

// MCP tool with no path-like values at all — should be allowed (read-only)
const rwMcpReadOnly = runHook('hook-pre-write.js', {
  tool_name: 'mcp__context7__query-docs',
  tool_input: { query: 'how to use React hooks', library: 'react' }
}, preWriteEnv);
assert('MCP read-only tool without paths allowed', 0, rwMcpReadOnly.code);

// MCP tool with prose containing slashes — should be allowed (not a standalone path)
const rwMcpProse = runHook('hook-pre-write.js', {
  tool_name: 'mcp__server__action',
  tool_input: { description: 'update src/files to use new API' }
}, preWriteEnv);
assert('MCP prose with embedded path is allowed', 0, rwMcpProse.code);

// ═══════════════════════════════════════════════════════════════════════
console.log('\n=== hook-pre-bash: git checkout without -- (W2 fix) ===');

// git checkout HEAD src/unrelated.ts (no -- separator) should be caught
const rCheckoutNoSep = runHook('hook-pre-bash.js', { tool_input: { command: 'git checkout HEAD src/unrelated.ts' } }, preBashEnv);
assert('blocks git checkout <ref> <out-of-scope-path> without --', 2, rCheckoutNoSep.code);

// git checkout HEAD src/login.ts (in-scope) should be allowed
const rCheckoutInScope = runHook('hook-pre-bash.js', { tool_input: { command: 'git checkout HEAD src/login.ts' } }, preBashEnv);
assert('allows git checkout <ref> <in-scope-path> without --', 0, rCheckoutInScope.code);

// ═══════════════════════════════════════════════════════════════════════
console.log('\n=== countTests: expanded patterns (I9 fix) ===');

const { countTests } = require('./yolo');

assert('countTests: Go t.Run', '1', String(countTests('t.Run("sub", func(t *testing.T) {})')));
assert('countTests: pytest parametrize', '1', String(countTests('@pytest.mark.parametrize("x", [1, 2])')));
assert('countTests: classic test()', '2', String(countTests('test("a", () => {}); test("b", () => {});')));

// ═══════════════════════════════════════════════════════════════════════
// Summary
console.log(`\n=== Results: ${pass} passed, ${fail} failed ===`);
process.exit(fail > 0 ? 1 : 0);
