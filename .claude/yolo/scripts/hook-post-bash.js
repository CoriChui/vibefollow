#!/usr/bin/env node
'use strict';

const path = require('path');
const fs = require('fs');
const os = require('os');
const { execSync } = require('child_process');
const { getActiveFeature, isPathInScope, auditLog, git, shellEscape } = require('./yolo');

const repo = process.env.CLAUDE_PROJECT_DIR || process.cwd();
const slug = getActiveFeature(repo);
if (!slug) process.exit(0);

const featureFile = path.join(repo, 'workspace', 'features', slug, 'feature.md');
if (!fs.existsSync(featureFile)) {
  // No plan file yet on a feature branch — mirror pre-write's grace period:
  // allow workspace/ writes so the plan can be created, skip delta enforcement.
  process.exit(0);
}

// ── Read pre-command snapshot ─────────────────────────────────────────
// Must match the key format in hook-pre-bash.js: session + slug.
const sessionKey = process.env.CLAUDE_SESSION_ID || process.ppid || process.pid;
if (!process.env.CLAUDE_SESSION_ID) {
  process.stderr.write('YOLO post-bash: CLAUDE_SESSION_ID not set — snapshot ID may be unreliable.\n');
}
const snapFile = path.join(os.tmpdir(), `yolo-snap-${sessionKey}-${slug}.txt`);
if (!fs.existsSync(snapFile)) {
  // Defense-in-depth: pre-bash hook and pre-write hook still enforce scope.
  if (process.env.CLAUDE_SESSION_ID) {
    process.stderr.write('YOLO post-bash: WARNING — snapshot missing despite CLAUDE_SESSION_ID being set. Pre-bash may have failed. Skipping delta check.\n');
    auditLog(repo, 'info', 'post-bash', slug, 'snapshot-missing', `sessionKey=${sessionKey}`);
  } else {
    process.stderr.write('YOLO post-bash: no snapshot found and no CLAUDE_SESSION_ID — skipping delta check.\n');
  }
  process.exit(0);
}

let snapshot;
try {
  snapshot = fs.readFileSync(snapFile, 'utf8');
  fs.unlinkSync(snapFile); // One-shot consumption
} catch { process.exit(0); }

// ── Compute delta (path-based to avoid false positives from staging changes) ──
function decodeCEscapes(s) {
  return s.replace(/^"|"$/g, '').replace(/\\t/g, '\t').replace(/\\n/g, '\n').replace(/\\\\/g, '\\')
    .replace(/\\([0-7]{3})/g, (_, oct) => String.fromCharCode(parseInt(oct, 8)))
    .replace(/\\x([0-9a-fA-F]{2})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
}

function extractPath(porcelainLine) {
  let p = porcelainLine.slice(3);
  if (p.includes(' -> ')) p = p.split(' -> ')[1];
  return decodeCEscapes(p);
}

const current = git('status --porcelain', repo);
const snapPaths = new Set(snapshot.split('\n').filter(Boolean).map(extractPath));
const currentLines = current.split('\n').filter(Boolean);
// Only consider paths that are NEW (not present in snapshot) as deltas
const deltaLines = currentLines.filter(l => !snapPaths.has(extractPath(l)));

if (deltaLines.length === 0) process.exit(0);

// ── Check scope of each delta path (with audit-log and cross-feature hardening) ──
const outOfScope = [];
const revertActions = [];
const AUDIT_LOG_REL = path.join('workspace', '.audit.log');

for (const line of deltaLines) {
  const xy = line.slice(0, 2);
  const pathPart = extractPath(line);

  // Hardened checks that cannot be bypassed by isPathInScope's workspace/ blanket-allow:
  const absPath = path.resolve(repo, pathPart);
  const relPath = path.relative(repo, absPath);

  // Audit log tamper detection (even though workspace/ is in scope)
  const isAuditLog = relPath === AUDIT_LOG_REL;

  // Cross-feature write detection
  const featurePrefix = path.join('workspace', 'features') + path.sep;
  let isCrossFeature = false;
  if (relPath.startsWith(featurePrefix)) {
    const parts = relPath.split(path.sep);
    if (parts.length >= 3 && parts[2] !== slug && parts[2] !== 'done') {
      isCrossFeature = true;
    }
  }

  if (!isAuditLog && !isCrossFeature && isPathInScope(featureFile, pathPart, repo)) continue;

  outOfScope.push(pathPart);
  if (xy === '??') {
    revertActions.push({ kind: 'untracked', path: pathPart });
  } else if (xy === 'A ' || xy === 'AM' || xy === 'AD') {
    revertActions.push({ kind: 'staged-new', path: pathPart });
  } else if (xy === 'D ' || xy === ' D' || xy === 'DD') {
    // Deleted file — restore from HEAD (checkout will recreate it)
    revertActions.push({ kind: 'checkout', path: pathPart });
  } else if (xy.startsWith('R') || xy === 'RM') {
    // Rename: revert both source and destination
    const rawPath = line.slice(3);
    const origPath = rawPath.includes(' -> ') ? decodeCEscapes(rawPath.split(' -> ')[0]) : '';
    revertActions.push({ kind: 'checkout', path: pathPart });
    if (origPath) revertActions.push({ kind: 'checkout', path: origPath });
  } else {
    revertActions.push({ kind: 'checkout', path: pathPart });
  }
}

if (outOfScope.length === 0) process.exit(0);

// ── Log all out-of-scope paths (even when bypassing) ─────────────────
const isBypass = process.env.YOLO_BYPASS === '1';
const doRevert = process.env.YOLO_POST_BASH_REVERT !== '0';
if (!doRevert) {
  process.stderr.write('YOLO post-bash: YOLO_POST_BASH_REVERT=0 — non-protected out-of-scope changes will NOT be auto-reverted (debug mode).\n');
}
for (const p of outOfScope) {
  const event = isBypass ? 'bypass' : (doRevert ? 'revert' : 'report');
  auditLog(repo, event, 'post-bash', slug, p, `delta:${deltaLines.length}`);
}

// ── Auto-revert ──────────────────────────────────────────────────────
// Always revert audit-log and cross-feature writes regardless of YOLO_POST_BASH_REVERT or YOLO_BYPASS
for (const action of revertActions) {
  const absP = path.resolve(repo, action.path);
  const relP = path.relative(repo, absP);
  const isProtected = relP === AUDIT_LOG_REL ||
    (relP.startsWith(path.join('workspace', 'features') + path.sep) &&
     relP.split(path.sep).length >= 3 && relP.split(path.sep)[2] !== slug && relP.split(path.sep)[2] !== 'done');

  if (isBypass && !isProtected) continue; // Bypass skips non-protected paths
  if (!doRevert && !isProtected) continue; // Skip non-protected paths when revert disabled

  try {
    if (action.kind === 'untracked') {
      const full = path.join(repo, action.path);
      if (fs.existsSync(full)) fs.unlinkSync(full);
    } else if (action.kind === 'staged-new') {
      try { execSync(`git -C ${shellEscape(repo)} reset HEAD -- ${shellEscape(action.path)}`, { stdio: 'pipe' }); } catch {}
      const full = path.join(repo, action.path);
      if (fs.existsSync(full)) fs.unlinkSync(full);
    } else {
      execSync(`git -C ${shellEscape(repo)} checkout HEAD -- ${shellEscape(action.path)}`, { stdio: 'pipe' });
    }
  } catch { /* best effort */ }
}

if (isBypass) {
  process.stderr.write(`YOLO post-bash: bypass honored (YOLO_BYPASS=1) — ${outOfScope.length} out-of-scope path(s) logged (protected paths still reverted).\n`);
  process.exit(0);
}

// ── Report ───────────────────────────────────────────────────────────
const verb = doRevert ? 'reverted' : 'detected (protected paths always reverted)';
process.stderr.write(`YOLO post-bash: ${verb} out-of-scope changes for feature '${slug}'.\n\n`);
process.stderr.write('Out-of-scope paths:\n');
for (const p of outOfScope) process.stderr.write(`  - ${p}\n`);
process.stderr.write('\n');

// Exit 0 after successful revert — the command executed and side effects were cleaned up.
// Exit 2 only when revert is disabled (out-of-scope changes remain on disk).
if (doRevert) process.exit(0);
process.exit(2);
