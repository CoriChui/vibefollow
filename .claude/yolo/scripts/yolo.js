'use strict';

const { execSync } = require('child_process');
const fs = require('fs');
const path = require('path');

function git(args, cwd = '.') {
  try {
    return execSync(`git ${args}`, { cwd, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] }).trim();
  } catch { return ''; }
}


function gitOk(args, cwd = '.') {
  try {
    execSync(`git ${args}`, { cwd, stdio: ['pipe', 'pipe', 'pipe'] });
    return true;
  } catch { return false; }
}

// Note: only extracts single-line values. Multi-line YAML values are not supported;
// use JSON bracket syntax for arrays (e.g. test_commands: ["cmd1", "cmd2"]).
function parseFrontmatter(file, field) {
  let content;
  try { content = fs.readFileSync(file, 'utf8'); } catch { return ''; }
  let inFm = false;
  for (const line of content.split('\n')) {
    if (line === '---') { if (inFm) break; inFm = true; continue; }
    if (!inFm) continue;
    const m = line.match(new RegExp(`^${field.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}:\\s*(.*)`));
    if (m) return m[1].trim().replace(/^["'](.+)["']$/, '$1');
  }
  return '';
}

function getActiveFeature(repo = '.') {
  const branch = git('symbolic-ref --short HEAD', repo);
  const m = branch.match(/^feature\/(.+)$/);
  return m ? m[1] : null;
}

// resolveFeatureForPath — determine which feature (if any) owns a given file path.
// Returns { slug, worktreePath, featureFile } if the target is inside a worktree
// whose branch is `feature/<slug>` and the expected feature file exists.
// Returns null if the target is outside any worktree, in a detached/non-feature
// worktree, or in a worktree whose feature file is missing.
// See framework-plan.md §5.6.2 for the full specification.
function resolveFeatureForPath(targetPath, repoRoot) {
  if (!targetPath) return null;
  if (!repoRoot) repoRoot = getRepoRoot();
  try { repoRoot = fs.realpathSync(repoRoot); } catch { return null; }

  // Resolve target to absolute realpath. Relative paths resolve against process.cwd()
  // (not repoRoot), so that relative paths typed from inside a worktree land in that
  // worktree, not in the main repo. See plan §5.6.2 case 7.
  let absTarget = path.isAbsolute(targetPath) ? targetPath : path.resolve(process.cwd(), targetPath);
  try {
    if (fs.existsSync(absTarget)) absTarget = fs.realpathSync(absTarget);
    else {
      const dir = path.dirname(absTarget);
      if (fs.existsSync(dir)) absTarget = path.join(fs.realpathSync(dir), path.basename(absTarget));
    }
  } catch {}

  // Get worktree list from git.
  const worktreeOutput = git('worktree list --porcelain', repoRoot);
  if (!worktreeOutput) return null;

  // Parse --porcelain format: blocks of "worktree <path>", "HEAD <sha>",
  // "branch <ref>" or "detached", separated by blank lines.
  const worktrees = [];
  let current = null;
  for (const line of worktreeOutput.split('\n')) {
    if (line.startsWith('worktree ')) {
      if (current) worktrees.push(current);
      current = { path: line.substring('worktree '.length) };
    } else if (line.startsWith('branch ') && current) {
      current.branch = line.substring('branch '.length);
    }
  }
  if (current) worktrees.push(current);

  // Resolve each worktree path to its realpath for comparison.
  for (const wt of worktrees) {
    try { wt.realpath = fs.realpathSync(wt.path); } catch { wt.realpath = wt.path; }
  }

  // Longest-prefix-wins for nested worktrees edge case.
  const sorted = [...worktrees].sort((a, b) => b.realpath.length - a.realpath.length);

  for (const wt of sorted) {
    if (absTarget !== wt.realpath && !absTarget.startsWith(wt.realpath + path.sep)) continue;
    // Target is inside this worktree.
    if (!wt.branch) continue; // detached HEAD — no feature attribution
    const m = wt.branch.match(/^refs\/heads\/feature\/(.+)$/);
    if (!m) continue; // not a feature branch — treat as unattributed
    const slug = m[1];
    const featureFile = path.join(wt.realpath, 'workspace', 'features', slug, 'feature.md');
    if (!fs.existsSync(featureFile)) {
      // On a feature branch but no feature file — corrupt state; return null.
      return null;
    }
    return { slug, worktreePath: wt.realpath, featureFile };
  }

  // Target is outside any worktree.
  return null;
}

function parseTrailer(repo, ref, name) {
  const msg = git(`log -1 --format=%B ${ref}`, repo);
  if (!msg) return null;
  try {
    const trailers = execSync('git interpret-trailers --parse', {
      input: msg, cwd: repo, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe']
    }).trim();
    const re = new RegExp(`^${name}:\\s*(.+)$`, 'im');
    const m = trailers.match(re);
    return m ? m[1].trim() : null;
  } catch { return null; }
}

const _phaseCache = new Map();

function getCurrentPhase(repo = '.', branch = 'HEAD') {
  const slug = getActiveFeature(repo);
  const sha = git('rev-parse --short=12 HEAD', repo);
  const key = `${sha}-${slug || 'nofeat'}-${branch}`;
  if (!process.env.YOLO_NO_PHASE_CACHE && _phaseCache.has(key)) return _phaseCache.get(key);

  const shas = git(`log -n 50 --format=%H --grep=^YOLO-Phase: ${branch}`, repo);
  for (const commit of shas.split('\n').filter(Boolean)) {
    const phase = parseTrailer(repo, commit, 'YOLO-Phase');
    if (!phase) continue;
    if (slug) {
      const feat = parseTrailer(repo, commit, 'YOLO-Feature');
      if (feat !== slug) continue;
    }
    _phaseCache.set(key, phase);
    return phase;
  }
  _phaseCache.set(key, '');
  return '';
}

function normalizePath(p, repoRoot) {
  const abs = path.resolve(repoRoot, p);
  try {
    if (fs.existsSync(abs)) return fs.realpathSync(abs);
    const dir = path.dirname(abs);
    if (fs.existsSync(dir)) return path.join(fs.realpathSync(dir), path.basename(abs));
  } catch {}
  return abs;
}

function getRepoRoot(featureFile) {
  if (featureFile) {
    const dir = path.dirname(featureFile);
    const root = git('rev-parse --show-toplevel', dir);
    if (root) try { return fs.realpathSync(root); } catch {}
  }
  const root = git('rev-parse --show-toplevel');
  if (root) try { return fs.realpathSync(root); } catch {}
  return fs.realpathSync(process.cwd());
}

function isPathInScope(featureFile, target, repoRoot) {
  if (!target) return false;
  if (!repoRoot) repoRoot = getRepoRoot(featureFile);
  try { repoRoot = fs.realpathSync(repoRoot); } catch { return false; }

  const absTarget = normalizePath(target, repoRoot);
  if (!absTarget.startsWith(repoRoot + path.sep) && absTarget !== repoRoot) return false;

  const rel = path.relative(repoRoot, absTarget);
  // Workspace blanket-allow with centralized cross-feature and audit-log protection.
  // Callers no longer need to duplicate these guards.
  if (rel === 'workspace' || rel.startsWith('workspace' + path.sep)) {
    if (rel === path.join('workspace', '.audit.log')) return false;
    if (featureFile) {
      const featDir = path.relative(repoRoot, path.dirname(path.resolve(repoRoot, featureFile)));
      const relParts = rel.split(path.sep);
      const featParts = featDir.split(path.sep);
      if (featParts[0] === 'workspace' && featParts[1] === 'features' && featParts.length >= 3
          && relParts[0] === 'workspace' && relParts[1] === 'features' && relParts.length >= 3
          && relParts[2] !== featParts[2] && relParts[2] !== 'done') {
        return false;
      }
    }
    return true;
  }
  if (!featureFile || !fs.existsSync(featureFile)) return false;

  const content = fs.readFileSync(featureFile, 'utf8');
  let inPlan = false;

  for (const line of content.split('\n')) {
    if (/^##\s+Plan/.test(line)) { inPlan = true; continue; }
    if (inPlan && /^##\s/.test(line)) break;
    if (!inPlan || !line.includes('files:')) continue;

    // Quote-aware split: don't split on commas inside quotes
    const raw = line.split('files:')[1];
    const entries = [];
    let cur = '', inQ = '';
    for (const ch of raw) {
      if (!inQ && (ch === '"' || ch === "'")) { inQ = ch; continue; }
      if (ch === inQ) { inQ = ''; continue; }
      if (ch === ',' && !inQ) { entries.push(cur.trim()); cur = ''; continue; }
      cur += ch;
    }
    if (cur.trim()) entries.push(cur.trim());

    for (let entry of entries) {
      entry = entry.replace(/\.$/, '');
      if (!entry) continue;

      const absEntry = normalizePath(entry, repoRoot);
      if (!absEntry.startsWith(repoRoot + path.sep) && absEntry !== repoRoot) continue;
      const entryRel = path.relative(repoRoot, absEntry);
      if (rel === entryRel || rel.startsWith(entryRel + path.sep)) return true;
    }
  }
  return false;
}

function auditLog(repo, event, hook, feature, target, extra = '') {
  try {
    const dir = path.join(repo, 'workspace');
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, '.audit.log');
    const ts = new Date().toISOString();
    const c = s => String(s).replace(/[\t\n\r]/g, ' ');
    fs.appendFileSync(file, [ts, event, hook, c(feature), c(target), c(extra)].join('\t') + '\n', { mode: 0o600 });
  } catch { process.stderr.write(`YOLO: audit log write failed for event '${event}'\n`); }
}

function readStdin() {
  try { return fs.readFileSync(0, 'utf8'); } catch { return ''; }
}

function parseStdin() {
  const raw = readStdin();
  if (!raw) return null;
  try { return JSON.parse(raw); } catch { return null; }
}

// ── Shared test-file detection (used by commit.js and verify-commit.js) ──
const TEST_FILE_RE = /(\.(test|spec)\.|_test\.|(^|\/)test_(?!(utils|helpers|fixtures|data|setup|support|factory|factories|config|base)\b)|__tests__\/|(^|\/)tests\/|(^|\/)test\/)/;
function countTests(str) {
  return (str.match(/(test\(|it\(|describe\(|def test_|#\[test\]|@Test|func Test|class Test|t\.Run\(|@pytest\.mark\.parametrize)/g) || []).length;
}
const SKIP_PATTERNS = /\.(skip|only)\b|xit\(|xdescribe\(|@pytest\.mark\.skip|@unittest\.skip|@disabled|@Disabled|#\[ignore\]/;

// ── Shell-escape a filename for safe interpolation ──
function shellEscape(s) {
  return "'" + s.replace(/'/g, "'\\''") + "'";
}

module.exports = {
  git, gitOk, getActiveFeature, resolveFeatureForPath, parseTrailer, getCurrentPhase,
  normalizePath, isPathInScope, getRepoRoot, // getRepoRoot, normalizePath, parseTrailer exported for testing
  auditLog, parseStdin, parseFrontmatter,
  TEST_FILE_RE, countTests, SKIP_PATTERNS, shellEscape,
};
