#!/usr/bin/env node
'use strict';

// Tests for resolveFeatureForPath per framework-plan.md §5.6.2.
// 10 cases that gate Phase 1 of the framework redesign.

const { execSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { resolveFeatureForPath } = require('./yolo');

let pass = 0, fail = 0;

function assertEq(label, expected, actual) {
  const eStr = JSON.stringify(expected);
  const aStr = JSON.stringify(actual);
  if (eStr === aStr) { console.log(`  PASS: ${label}`); pass++; }
  else { console.log(`  FAIL: ${label}\n    expected: ${eStr}\n    actual:   ${aStr}`); fail++; }
}

function assertNull(label, actual) {
  if (actual === null) { console.log(`  PASS: ${label}`); pass++; }
  else { console.log(`  FAIL: ${label}\n    expected: null\n    actual:   ${JSON.stringify(actual)}`); fail++; }
}

function assertFeature(label, expectedSlug, actual) {
  if (actual && actual.slug === expectedSlug) { console.log(`  PASS: ${label}`); pass++; }
  else { console.log(`  FAIL: ${label}\n    expected slug: ${expectedSlug}\n    actual:        ${JSON.stringify(actual)}`); fail++; }
}

// ── Fixture setup ─────────────────────────────────────────────────────
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'yolo-resolve-'));
process.on('exit', () => { try { execSync(`rm -rf "${tmp}"`); } catch {} });

const repo = fs.realpathSync(fs.mkdtempSync(path.join(tmp, 'repo-')));
execSync('git init -q -b main', { cwd: repo });
execSync('git config user.email "t@t.t"', { cwd: repo });
execSync('git config user.name "t"', { cwd: repo });

// Initial commit so worktree add can work.
fs.writeFileSync(path.join(repo, 'README.md'), '# test\n');
execSync('git add README.md && git commit -q -m seed', { cwd: repo });

// Feature A worktree at .git/yolo/worktrees/feature-a (matches framework-plan.md §5.6.1 layout).
const wtDir = path.join(repo, '.git', 'yolo', 'worktrees');
fs.mkdirSync(wtDir, { recursive: true });
const wtA = path.join(wtDir, 'feature-a');
execSync(`git worktree add -q -b feature/feature-a "${wtA}"`, { cwd: repo });

// Feature file for feature-a.
const featADir = path.join(wtA, 'workspace', 'features', 'feature-a');
fs.mkdirSync(featADir, { recursive: true });
fs.writeFileSync(path.join(featADir, 'feature.md'), `---
branch: feature/feature-a
---

## Plan
1. [ ] Task 1
  - files: services/api/src/foo.ts
  - test: none
`);

// Subdir inside worktree for test case 3.
fs.mkdirSync(path.join(wtA, 'nested', 'a'), { recursive: true });
fs.writeFileSync(path.join(wtA, 'nested', 'a', 'b.ts'), '// b\n');

// Feature B worktree, but no feature file (for test case 9).
const wtB = path.join(wtDir, 'feature-b');
execSync(`git worktree add -q -b feature/feature-b "${wtB}"`, { cwd: repo });
// Intentionally do NOT create workspace/features/feature-b/feature.md

// A regular file outside any worktree for symlink and outside-repo cases.
const outsideDir = path.join(tmp, 'outside');
fs.mkdirSync(outsideDir, { recursive: true });
const outsideFile = path.join(outsideDir, 'unrelated.ts');
fs.writeFileSync(outsideFile, '// unrelated\n');

// Create a real file inside feature-a worktree for tests that need a real target.
const fooTs = path.join(wtA, 'services', 'api', 'src', 'foo.ts');
fs.mkdirSync(path.dirname(fooTs), { recursive: true });
fs.writeFileSync(fooTs, '// foo\n');

// Symlink INTO worktree (case 4).
const symlinkIntoWorktree = path.join(tmp, 'link-into-wt');
fs.symlinkSync(fooTs, symlinkIntoWorktree);

// Symlink inside worktree pointing OUT (case 5).
const symlinkOutOfWorktree = path.join(wtA, 'link-to-outside.ts');
fs.symlinkSync(outsideFile, symlinkOutOfWorktree);

console.log(`\n=== resolveFeatureForPath (fixture at ${repo}) ===`);

// ── Test cases ──

// Case 1: Main repo edit → null
assertNull(
  '1. main repo file (README.md) returns null (drift)',
  resolveFeatureForPath(path.join(repo, 'README.md'), repo)
);

// Case 2: Feature worktree edit → {slug: feature-a}
assertFeature(
  '2. feature-a worktree file returns feature-a',
  'feature-a',
  resolveFeatureForPath(path.join(wtA, 'services', 'api', 'src', 'foo.ts'), repo)
);

// Case 3: Subdir edit → {slug: feature-a}
assertFeature(
  '3. nested subdir in feature-a returns feature-a',
  'feature-a',
  resolveFeatureForPath(path.join(wtA, 'nested', 'a', 'b.ts'), repo)
);

// Case 4: Symlink INTO worktree → {slug: feature-a} after realpath
assertFeature(
  '4. symlink from outside pointing into feature-a worktree resolves to feature-a',
  'feature-a',
  resolveFeatureForPath(symlinkIntoWorktree, repo)
);

// Case 5: Symlink OUT of worktree → null
assertNull(
  '5. symlink inside feature-a pointing to outside file returns null',
  resolveFeatureForPath(symlinkOutOfWorktree, repo)
);

// Case 6: Relative path resolved from main (cwd=main) → null
// We simulate this by passing a relative path with repoRoot=main repo.
const prevCwd = process.cwd();
process.chdir(repo);
try {
  assertNull(
    '6. relative path ./README.md with cwd=main returns null',
    resolveFeatureForPath('README.md', repo)
  );
} finally {
  process.chdir(prevCwd);
}

// Case 7: Relative path resolved from worktree (cwd=worktree) → {slug: feature-a}
process.chdir(wtA);
try {
  assertFeature(
    '7. relative path ./services/api/src/foo.ts with cwd=feature-a worktree returns feature-a',
    'feature-a',
    resolveFeatureForPath('services/api/src/foo.ts', repo)
  );
} finally {
  process.chdir(prevCwd);
}

// Case 8: Absolute path outside repo entirely → null
assertNull(
  '8. absolute path outside repo (/tmp/.../outside/unrelated.ts) returns null',
  resolveFeatureForPath(outsideFile, repo)
);

// Case 9: Missing feature file on feature branch → null (with implicit warning semantics)
assertNull(
  '9. feature-b worktree with no feature.md returns null',
  resolveFeatureForPath(path.join(wtB, 'some-file.ts'), repo)
);

// Case 10: Null / empty input → null
assertNull(
  '10. empty string target returns null',
  resolveFeatureForPath('', repo)
);

// Additional edge cases to strengthen the suite:

// Detached HEAD worktree → null
const wtDetached = path.join(wtDir, 'detached');
execSync(`git worktree add -q --detach "${wtDetached}" HEAD`, { cwd: repo });
assertNull(
  'extra: detached HEAD worktree returns null',
  resolveFeatureForPath(path.join(wtDetached, 'anything.ts'), repo)
);

// Non-feature branch worktree → null
execSync(`git worktree add -q -b some-other-branch "${path.join(wtDir, 'other')}"`, { cwd: repo });
assertNull(
  'extra: non-feature branch worktree returns null',
  resolveFeatureForPath(path.join(wtDir, 'other', 'file.ts'), repo)
);

// Result shape check
const result = resolveFeatureForPath(path.join(wtA, 'services', 'api', 'src', 'foo.ts'), repo);
if (result && result.slug === 'feature-a' && result.worktreePath && result.featureFile
    && fs.existsSync(result.featureFile)) {
  console.log(`  PASS: result has slug, worktreePath, and existing featureFile`);
  pass++;
} else {
  console.log(`  FAIL: result shape incorrect: ${JSON.stringify(result)}`);
  fail++;
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail > 0 ? 1 : 0);
