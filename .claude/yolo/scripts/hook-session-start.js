#!/usr/bin/env node
'use strict';

const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { getActiveFeature, getCurrentPhase, auditLog, git } = require('./yolo');

// Verify hook integrity manifest per framework-plan.md §5.5.4.
// On mismatch, warn and set YOLO_INTEGRITY_DOWNGRADE=1 in the injected context
// so the orchestrator knows the framework is running in reduced-trust mode.
function verifyHookIntegrity(repo) {
  try {
    const hashesFile = path.join(repo, '.claude', 'yolo', 'scripts', '.hashes');
    if (!fs.existsSync(hashesFile)) return { ok: true, missing: true };
    const expected = JSON.parse(fs.readFileSync(hashesFile, 'utf8'));
    const mismatches = [];
    for (const [name, expectedHash] of Object.entries(expected)) {
      const scriptPath = path.join(repo, '.claude', 'yolo', 'scripts', name);
      if (!fs.existsSync(scriptPath)) { mismatches.push(`${name} (missing)`); continue; }
      const data = fs.readFileSync(scriptPath);
      const actual = 'sha256:' + crypto.createHash('sha256').update(data).digest('hex');
      if (actual !== expectedHash) mismatches.push(name);
    }
    return { ok: mismatches.length === 0, mismatches };
  } catch (e) {
    return { ok: false, error: e.message };
  }
}

try {
  const repo = process.env.CLAUDE_PROJECT_DIR || process.cwd();
  const slug = getActiveFeature(repo);

  let context;

  if (slug) {
    const phase = getCurrentPhase(repo) || 'plan';
    const featureFile = path.join(repo, 'workspace', 'features', slug, 'feature.md');
    if (fs.existsSync(featureFile)) {
      context = `YOLO active feature: ${slug} (phase: ${phase}). ` +
        `Feature plan at ${featureFile}. ` +
        `Scope enforcement is ON — edits outside the plan's declared files will be blocked. ` +
        `Drive the loop: think → plan → do → check → ship. ` +
        `Use .claude/yolo/scripts/commit.js for commits (adds YOLO-Feature/YOLO-Phase trailers). ` +
        `Use .claude/yolo/scripts/reconcile.js to check progress against git evidence.`;
    } else {
      context = `YOLO: on feature branch '${slug}' but no plan file at ${featureFile}. ` +
        `Create the plan file to enable scope enforcement, or switch to main.`;
    }
  } else {
    // Check for existing features
    const featDir = path.join(repo, 'workspace', 'features');
    let features = [];
    try {
      const dirs = fs.readdirSync(featDir, { withFileTypes: true });
      features = dirs
        .filter(d => d.isDirectory() && d.name !== 'done')
        .filter(d => fs.existsSync(path.join(featDir, d.name, 'feature.md')))
        .map(d => d.name);
    } catch (e) {
      process.stderr.write(`YOLO session-start: could not read features dir: ${e.message}\n`);
    }

    if (features.length > 0) {
      context = `YOLO: not on a feature branch. Existing features: ${features.join(', ')}. ` +
        `Switch to a feature branch to resume, or describe new work to start.`;
    } else {
      context = `YOLO framework available. To start a feature: describe what you want to build. ` +
        `I'll create a feature branch, write a plan at workspace/features/<slug>/feature.md, ` +
        `and drive the loop (think → plan → do → check → ship) with scope enforcement.`;
    }
  }

  const branch = git('symbolic-ref --short HEAD', repo) || 'detached';
  auditLog(repo, 'session-start', 'session', slug || '', branch, '');

  // Hook integrity check.
  const integrity = verifyHookIntegrity(repo);
  if (!integrity.ok && !integrity.missing) {
    const detail = integrity.mismatches ? integrity.mismatches.join(', ') : (integrity.error || 'unknown');
    const warning =
      `\n\nWARNING: hook integrity mismatch detected. Modified or missing: ${detail}. ` +
      `The framework is running in reduced-trust mode. Regenerate hashes with ` +
      `'node .claude/yolo/scripts/generate-hashes.js' after confirming the changes are intentional.`;
    context += warning;
    auditLog(repo, 'hook-integrity-mismatch', 'session', slug || '', '', detail);
  }

  process.stdout.write(JSON.stringify({
    hookSpecificOutput: {
      hookEventName: 'SessionStart',
      additionalContext: context,
    }
  }));
} catch (e) {
  // Fallback: always output valid JSON so Claude gets some session context
  process.stdout.write(JSON.stringify({
    hookSpecificOutput: {
      hookEventName: 'SessionStart',
      additionalContext: `YOLO framework available (session-start hook encountered an error: ${e.message}). Describe what you want to build.`,
    }
  }));
}
