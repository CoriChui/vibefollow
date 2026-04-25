#!/usr/bin/env node
'use strict';

// PreToolUse hook for Edit/Write/MultiEdit/NotebookEdit and MCP write tools.
//
// Implements the tiered protection model from framework-plan.md §5.5:
//   - Audit substrate (audit.log, drift.log, manifest.json, requirements.md,
//     hook scripts) — prescriptive; block unless bypassed with a reason.
//   - Code files (inside any worktree, inside the main repo tree) — advisory;
//     emit a stderr warning and append a drift log entry, but do not block.
//
// Fails open in CI and non-interactive environments (see §5.5.3).
//
// See also: framework-plan.md §5.6.2 for resolveFeatureForPath semantics.

const path = require('path');
const fs = require('fs');
const { parseStdin, resolveFeatureForPath, isPathInScope, auditLog } = require('./yolo');
const { append: driftAppend } = require('./drift-append');

// ── Fail-open matrix ──────────────────────────────────────────────────
// Non-interactive environments must never block. They record an audit entry and exit 0.
function isNonInteractive() {
  if (process.env.YOLO_HOOKS_DISABLE === '1') return 'YOLO_HOOKS_DISABLE';
  if (process.env.CI) return 'CI';
  if (process.env.GITHUB_ACTIONS) return 'GITHUB_ACTIONS';
  if (process.env.GITLAB_CI) return 'GITLAB_CI';
  // CLAUDE_PROJECT_DIR is a strong signal of interactive Claude Code session;
  // if set, stay interactive even without a TTY.
  if (!process.env.CLAUDE_PROJECT_DIR && !process.stdin.isTTY) return 'no-tty';
  return null;
}

const repo = process.env.CLAUDE_PROJECT_DIR || process.cwd();

{
  const niReason = isNonInteractive();
  if (niReason) {
    try { auditLog(repo, 'hook-bypass-ci', 'pre-write', '', '', niReason); } catch {}
    process.exit(0);
  }
}

// ── Parse stdin ───────────────────────────────────────────────────────
const input = parseStdin();
if (!input) {
  // Failed to parse JSON — fail closed (this is a framework invariant violation,
  // not a user edit; we don't want silent failures here).
  process.stderr.write('Blocked: YOLO hook failed to parse Edit/Write tool input as JSON.\n');
  process.exit(2);
}

const tool = input?.tool_name || 'unknown';

// ── Extract target paths ──────────────────────────────────────────────
const targets = [];
const primaryTarget = input?.tool_input?.file_path || input?.tool_input?.notebook_path || '';
if (primaryTarget) targets.push(primaryTarget);

if (tool.startsWith('mcp__') && input?.tool_input) {
  const PATH_FIELDS = ['file_path', 'path', 'directory', 'notebook_path', 'repo', 'cwd', 'working_directory', 'target', 'destination', 'source'];
  for (const [k, v] of Object.entries(input.tool_input)) {
    if (typeof v !== 'string' || !v || targets.includes(v)) continue;
    if (PATH_FIELDS.includes(k)) {
      targets.push(v);
    } else if ((v.includes('/') || v.includes('\\')) && !/^https?:\/\//i.test(v) && !v.includes(' ') && (
      /\.\w{1,10}$/.test(v) || /^[.\/]/.test(v) || (v.split('/').filter(Boolean).length >= 2)
    )) {
      targets.push(v);
    }
  }
}

if (targets.length === 0) {
  if (tool.startsWith('mcp__') && input?.tool_input) {
    // Fail-closed for MCP tools with suspicious path-like values not captured above.
    const hasSuspiciousPath = Object.values(input.tool_input).some(v =>
      typeof v === 'string' && v.trim() && !v.trim().includes(' ') &&
      (v.includes('/') || v.includes('\\')) && !/^https?:\/\//i.test(v.trim()) &&
      v.trim().split('/').filter(Boolean).length >= 2
    );
    if (hasSuspiciousPath) {
      process.stderr.write(`YOLO gate: MCP tool '${tool}' blocked — path-like values in non-standard fields could not be validated.\n`);
      auditLog(repo, 'block', 'pre-write', '', 'no-path', `${tool} (suspicious path values)`);
      process.exit(2);
    }
  }
  process.exit(0);
}

// ── Bypass helpers ────────────────────────────────────────────────────
// Per-operation bypass with required reason string (replaces session-wide YOLO_BYPASS=1).
// YOLO_BYPASS="reason" — session-wide bypass. Reason required; '1' or 'true' rejected.
function bypassReason() {
  const b = process.env.YOLO_BYPASS;
  if (!b) return null;
  if (b === '1' || b === 'true' || !b.trim()) return null;
  return b.trim();
}

// ── Audit substrate classifier ────────────────────────────────────────
// Paths that must be protected prescriptively. See framework-plan.md §5.5.1.
function isAuditSubstrate(relTarget) {
  // Audit log and drift logs.
  if (relTarget === path.join('workspace', '.audit.log')) return 'audit-log';
  if (relTarget === path.join('workspace', '.drift.log')) return 'drift-log';
  if (/^workspace[/\\]features[/\\][^/\\]+[/\\]drift\.log$/.test(relTarget)) return 'feature-drift-log';
  // Drift infrastructure directory (will be populated in Phase 2).
  if (relTarget.startsWith(path.join('.claude', 'yolo', 'state', 'drift') + path.sep)) return 'drift-state';
  // Intake manifests.
  if (/^workspace[/\\]initiatives[/\\][^/\\]+[/\\]intake[/\\]\.manifest\.json$/.test(relTarget)) return 'intake-manifest';
  // Requirements tables.
  if (/^workspace[/\\]initiatives[/\\][^/\\]+[/\\]requirements\.md$/.test(relTarget)) return 'requirements';
  // Hook integrity manifest.
  if (relTarget === path.join('.claude', 'yolo', 'scripts', '.hashes')) return 'hook-hashes';
  return null;
}

// Hook scripts themselves — protected to prevent silent supply-chain compromise.
function isHookScript(relTarget) {
  // .claude/yolo/scripts/hook-*.js and the core library yolo.js.
  return /^\.claude[/\\]yolo[/\\]scripts[/\\](hook-[a-z-]+\.js|yolo\.js)$/.test(relTarget);
}

// ── Cross-feature guard ───────────────────────────────────────────────
// Writing to another feature's workspace directory is still blocked — even in
// advisory mode — because the edit belongs to a different feature's scope entirely.
function isCrossFeatureWrite(relTarget, activeSlug) {
  if (!activeSlug) return false;
  const m = relTarget.match(/^workspace[/\\]features[/\\]([^/\\]+)[/\\]/);
  if (!m) return false;
  const targetSlug = m[1];
  return targetSlug !== activeSlug && targetSlug !== 'done';
}

// Drift appending is delegated to the shared drift-append.js module
// (per-session shards, hash chain, secret redaction, rotation — see
// framework-plan.md §5.10 and scripts/drift-append.js).

// ── Per-target decision ───────────────────────────────────────────────
for (const target of targets) {
  // Allow /tmp, /dev, /var/tmp (genuinely out of repo)
  if (/^\/(tmp|dev|var\/tmp)\//.test(target)) continue;

  const absTarget = path.resolve(repo, target);
  const relTarget = path.relative(repo, absTarget);

  // Tier 1a: Audit substrate files are prescriptively protected.
  const subKind = isAuditSubstrate(relTarget);
  if (subKind) {
    const reason = bypassReason();
    if (reason) {
      auditLog(repo, 'bypass', 'pre-write', '', target, `${tool} (${subKind}) :: ${reason}`);
      continue;
    }
    process.stderr.write(
      `YOLO gate: direct writes to audit substrate (${subKind}) are blocked.\n\n` +
      `Why: this file is part of the framework's integrity guarantee. It must be\n` +
      `written only through framework scripts.\n\n` +
      `Fix options:\n` +
      `  1. Use the framework's normal flow (most edits do not need this file).\n` +
      `  2. If this is genuinely intentional, set YOLO_BYPASS="reason string".\n\n` +
      `Tool: ${tool}\n` +
      `Target: ${target}\n`
    );
    auditLog(repo, 'block', 'pre-write', '', target, `${tool} (${subKind})`);
    process.exit(2);
  }

  // Tier 1b: Hook scripts themselves are prescriptively protected.
  if (isHookScript(relTarget)) {
    const reason = bypassReason();
    if (reason) {
      auditLog(repo, 'bypass', 'pre-write', '', target, `${tool} (hook-script) :: ${reason}`);
      continue;
    }
    process.stderr.write(
      `YOLO gate: direct writes to framework hook scripts are blocked.\n\n` +
      `Why: modifying hook scripts could silently compromise the framework's enforcement.\n\n` +
      `Fix options:\n` +
      `  1. Work on the framework from a dedicated feature with an explicit reason.\n` +
      `  2. Set YOLO_BYPASS="reason string" for this session.\n\n` +
      `Tool: ${tool}\n` +
      `Target: ${target}\n`
    );
    auditLog(repo, 'block', 'pre-write', '', target, `${tool} (hook-script)`);
    process.exit(2);
  }

  // Tier 2: Code files — resolve owning feature.
  const feature = resolveFeatureForPath(target, repo);
  const activeSlug = feature ? feature.slug : '';

  // Cross-feature writes to another feature's workspace directory are still blocked.
  // This prevents accidental trampling of a parallel feature's plan/drift/etc.
  if (isCrossFeatureWrite(relTarget, activeSlug)) {
    const reason = bypassReason();
    if (reason) {
      auditLog(repo, 'bypass', 'pre-write', activeSlug, target, `${tool} (cross-feature) :: ${reason}`);
      continue;
    }
    process.stderr.write(
      `YOLO gate: cross-feature write to '${target}' blocked (active feature: '${activeSlug}').\n\n` +
      `Fix options:\n` +
      `  1. Switch to the target feature's worktree if the edit belongs there.\n` +
      `  2. Split into a separate feature.\n` +
      `  3. Set YOLO_BYPASS="reason string".\n\n` +
      `Tool: ${tool}\n`
    );
    auditLog(repo, 'block', 'pre-write', activeSlug, target, `${tool} (cross-feature)`);
    process.exit(2);
  }

  // If the target lives in a known feature worktree and is in-plan, allow silently.
  if (feature && isPathInScope(feature.featureFile, target, repo)) {
    continue;
  }

  // Out of plan or no feature attribution → advisory warning + drift entry.
  // Do NOT block. This is the Tier 2 advisory enforcement.
  const label = feature ? `feature '${feature.slug}'` : 'main (no active feature)';
  process.stderr.write(`YOLO advisory: '${target}' is outside ${label} plan scope. Logged to drift.\n`);
  driftAppend(repo, { feature: activeSlug, tool, target, summary: 'write' });
  auditLog(repo, 'drift', 'pre-write', activeSlug, target, tool);
  // Fall through — do not exit.
}

process.exit(0);
