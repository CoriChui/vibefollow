#!/usr/bin/env node
'use strict';

const path = require('path');
const fs = require('fs');
const os = require('os');
const { parseStdin, getActiveFeature, isPathInScope, auditLog, git } = require('./yolo');

// ── Fail-open matrix ──────────────────────────────────────────────────
// Per framework-plan.md §5.5.3: non-interactive environments fail open with audit.
function isNonInteractive() {
  if (process.env.YOLO_HOOKS_DISABLE === '1') return 'YOLO_HOOKS_DISABLE';
  if (process.env.CI) return 'CI';
  if (process.env.GITHUB_ACTIONS) return 'GITHUB_ACTIONS';
  if (process.env.GITLAB_CI) return 'GITLAB_CI';
  if (!process.env.CLAUDE_PROJECT_DIR && !process.stdin.isTTY) return 'no-tty';
  return null;
}

const repo = process.env.CLAUDE_PROJECT_DIR || process.cwd();

{
  const niReason = isNonInteractive();
  if (niReason) {
    try { auditLog(repo, 'hook-bypass-ci', 'pre-bash', '', '', niReason); } catch {}
    process.exit(0);
  }
}

const input = parseStdin();
if (!input) {
  process.stderr.write('Blocked: YOLO hook failed to parse Bash tool input as JSON.\n');
  process.exit(2);
}

const command = input?.tool_input?.command || '';
if (!command) process.exit(0);

const slug = getActiveFeature(repo);

// ── Bypass helper (per framework-plan.md §5.5.2) ──────────────────────
function bypassReason() {
  const b = process.env.YOLO_BYPASS;
  if (!b || b === '1' || b === 'true' || !b.trim()) return null;
  return b.trim();
}

// ── 1. Destructive git operations ────────────────────────────────────
const BLOCKED = [
  /\bgit\s+push\s+[^;&|]*(-f|--force|--force-with-lease)\b/,
  /\bgit\s+push\s+--delete\b/, /\bgit\s+push\s+\S+\s+:\S/,
  /\bgit\s+reset\s+--hard\b/, /\bgit\s+clean\s+-f/,
  /\bgit\s+checkout\s+(-\S+\s+)*\.(\s|$)/, /\bgit\s+restore\s+(-\S+\s+)*\.(\s|$)/, /\bgit\s+branch\s+(-D|--delete\s+--force|--force\s+--delete)\b/,
  /\bgit\s+stash\s+drop\b/, /\bgit\s+stash\s+clear\b/,
  /\bgit\s+rebase\s+[^;&|]*-i\b/, /\bgit\s+rebase\s+--interactive\b/,
  /\bgit\s+rebase\s+(?!--continue|--abort|--skip|--quit)[^;&|]*\b(main|master|origin\/)\b/,
  /\bgit\s+rebase\s+--onto\b/,
  /\bgit\s+update-ref\b/, /\bgit\s+filter-branch\b/,
  // Match git commit as a subcommand (not as a word in arguments like --grep=commit)
  /\bgit\s+(-[^\s;&|]+\s+)*([^\s;&|]+\s+)?commit(\s|$|[;&|])/,
  /\bgit-commit\b/, // direct binary invocation
  /\bgit\s+(?:hash-object|update-index|write-tree|commit-tree)\b/,
  // Phase 1 additions (framework-plan.md §5.5.1):
  /\bgit\s+worktree\s+remove\s+[^;&|]*(--force|-f)\b/, // force-remove worktree — data loss
  /\bgit\s+worktree\s+prune\b/, // silent worktree cleanup
  /\bgit\s+gc\s+[^;&|]*--prune\b/, // aggressive object pruning
  /\bgit\s+reflog\s+expire\b/, // destroys recovery path
  /\bgit\s+notes\s+(prune|add\s+-f|add\s+--force)\b/, // notes tampering
  /\bgit\s+push\s+\S+\s+\+\S/, // plus-refspec force push (e.g., git push origin +main)
  /\bchattr\b/, /\bchflags\b/, /\bsetfacl\b/, // filesystem attribute changes
];
for (const re of BLOCKED) {
  if (re.test(command)) {
    process.stderr.write(`Blocked: '${re}' is not allowed in agent context.\n`);
    auditLog(repo, 'block', 'pre-bash', slug || 'none', 'destructive-git', command.slice(0, 200));
    process.exit(2);
  }
}

// ── 2. Feature-file and audit-log tamper protection ──────────────────
// Allow 'mv' to done/ only for the active feature (Ship step moves completed features there)
const mvToDoneRe = slug
  ? new RegExp(`\\bmv\\s[^;&|]*workspace/features/${slug.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s+workspace/features/done(/|\\b)`)
  : null;
const isMvToDone = mvToDoneRe ? mvToDoneRe.test(command) : false;
if (!isMvToDone &&
    (/\b(rm|mv|unlink|shred|truncate|git\s+rm)\s[^;&|]*workspace\/features\/[^/]+\/feature\.md/.test(command) ||
     /\b(rm|mv|unlink|shred|truncate|git\s+rm)\s[^;&|]*workspace\/features\/[^/]+\/?(\s|$)/.test(command) ||
     /\bfind\s[^;&|]*workspace\/features\/[^;&|]*-exec\s[^;&|]*(rm|mv|unlink|shred)/.test(command) ||
     /\bxargs\s[^;&|]*(rm|mv|unlink|shred)[^;&|]*workspace\/features\//.test(command) ||
     /workspace\/features\/[^;&|]*\|\s*xargs\s[^;&|]*(rm|mv|unlink|shred)/.test(command))) {
  process.stderr.write('Blocked: command tampers with a feature plan file or directory.\n');
  auditLog(repo, 'block', 'pre-bash', slug || 'none', 'tamper-feature-file', command.slice(0, 200));
  process.exit(2);
}
// Audit substrate tamper guard — extended to drift logs, manifests, requirements,
// and hook integrity manifest per framework-plan.md §5.5.1.
const AUDIT_SUBSTRATE_PATTERNS = [
  /workspace\/\.audit\.log/,
  /workspace\/\.drift\.log/,
  /workspace\/features\/[^/\s;&|]+\/drift\.log/,
  /\.claude\/yolo\/state\/drift\//,
  /workspace\/initiatives\/[^/\s;&|]+\/intake\/\.manifest\.json/,
  /workspace\/initiatives\/[^/\s;&|]+\/requirements\.md/,
  /\.claude\/yolo\/scripts\/\.hashes/,
  /\.claude\/yolo\/scripts\/(hook-[a-z-]+\.js|yolo\.js)/,
];
const TAMPER_VERBS = /\b(rm|mv|unlink|shred|truncate|tee|cp|git\s+rm|sed\s+[^;&|]*-i|perl\s+[^;&|]*-i|dd\b[^;&|]*\bof=|>\s*)/;
for (const subPat of AUDIT_SUBSTRATE_PATTERNS) {
  const tamper = new RegExp(TAMPER_VERBS.source + '[^;&|]*' + subPat.source);
  if (tamper.test(command)) {
    const reason = bypassReason();
    if (reason) {
      auditLog(repo, 'bypass', 'pre-bash', slug || '', 'tamper-audit-substrate', `${command.slice(0, 200)} :: ${reason}`);
      break; // fall through to the rest of the hook
    }
    process.stderr.write('Blocked: command tampers with audit substrate (audit log, drift log, manifest, requirements, or hook script). Set YOLO_BYPASS="reason" if intentional.\n');
    auditLog(repo, 'block', 'pre-bash', slug || 'none', 'tamper-audit-substrate', command.slice(0, 200));
    process.exit(2);
  }
}

// ── 3. Write-redirection scope gate ───────────────────────────────────
// By design: scope enforcement is feature-branch-only. On non-feature branches
// (e.g., main), only destructive-git and tamper protection above apply.
if (!slug) process.exit(0);

// ── 4. Snapshot for post-bash delta check (feature branches only) ────
// Snapshot key: session ID + feature slug. This prevents collisions when
// multiple sessions work on different features in parallel worktrees.
// Without CLAUDE_SESSION_ID, ppid is the fallback (same parent for pre/post).
try {
  const porcelain = git('status --porcelain', repo);
  const sessionKey = process.env.CLAUDE_SESSION_ID || process.ppid || process.pid;
  if (!process.env.CLAUDE_SESSION_ID) {
    process.stderr.write('YOLO pre-bash: CLAUDE_SESSION_ID not set — snapshot ID may be unreliable.\n');
  }
  const snapFile = path.join(os.tmpdir(), `yolo-snap-${sessionKey}-${slug}.txt`);
  fs.writeFileSync(snapFile, porcelain, { mode: 0o600 });
} catch { /* best-effort */ }

const featureFile = path.join(repo, 'workspace', 'features', slug, 'feature.md');
if (!fs.existsSync(featureFile)) process.exit(0);

// Extract write targets from command.
// NOTE: Static command analysis cannot detect programmatic writes (node -e,
// python -c, dd of=, heredoc). The post-bash hook provides defense-in-depth
// by checking git status deltas after every command.
const targets = new Set();

// Strip quoted strings to avoid false positives (e.g., node -e "if (x >= 5)")
// Known limitations:
// - Backtick and $() constructs are not stripped — redirect targets inside them
//   (e.g., > $(echo evil.ts)) may be missed. Post-bash delta check provides defense-in-depth.
// - Programmatic writes via interpreters (python -c, node -e, ruby -e) cannot be
//   statically analyzed. Post-bash delta check catches file changes visible to git status.
// - POSIX single quotes have NO escape sequences, so /'[^']*'/g is correct for
//   stripping. `it'\''s` is three concatenated parts — the regex strips the quoted
//   parts and leaves the escaped single quote, which is harmless for redirect detection.
const unquoted = command.replace(/"(?:[^"\\]|\\.)*"/g, '""').replace(/'[^']*'/g, "''");

// Shell redirections: > file, >> file, &> file, n> file
for (const m of unquoted.matchAll(/\d*[&]?>{1,2}\s*([^\s;&|<>]+)/g)) {
  const t = m[1].replace(/^["']|["']$/g, '');
  if (!/^&\d/.test(t)) targets.add(t); // Skip &1, &2 fd redirects
}

// Heredoc with file redirection: cmd <<EOF > file, cmd <<'EOF' > file
// The heredoc itself isn't a write target, but commands using heredocs often
// combine with redirections (already caught above). Flag heredoc + cat/tee combos.
for (const m of unquoted.matchAll(/\bcat\s+<<\s*['"]?\w+['"]?\s*(?:>{1,2})\s*([^\s;&|<>]+)/g)) {
  targets.add(m[1]);
}

// sed -i: find ALL sed invocations in the command, extract file targets
for (const sedMatch of unquoted.matchAll(/\bsed\s+([^;&|]+)/g)) {
  if (!/-i/.test(sedMatch[1])) continue;
  const parts = sedMatch[1].split(/\s+/).filter(Boolean);
  let pastExpression = false;
  for (const p of parts) {
    if (p === '-i' || p.startsWith('-i') || (p.startsWith('-') && p !== '-e')) continue;
    if (p === '-e') { pastExpression = false; continue; }
    if (!pastExpression && (/^[sy]\//.test(p) || /^[\/0-9$]/.test(p) || /^[aicdbDgGhHlnNpPqQrRwW]$/.test(p))) { pastExpression = true; continue; }
    if (pastExpression || !/^[sy]\//.test(p)) {
      if (!p.startsWith('-') && p !== "''" && p !== '""') targets.add(p);
      pastExpression = true;
    }
  }
}

// tee: all non-flag args after tee (use unquoted for consistency)
for (const teeMatch of unquoted.matchAll(/\btee\s+([^;&|]+)/g)) {
  for (const token of teeMatch[1].trim().split(/\s+/)) {
    if (!token.startsWith('-')) targets.add(token);
  }
}

// cp/mv: find ALL invocations, extract last non-flag token as target
for (const cmd of ['cp', 'mv']) {
  const re = new RegExp(`\\b${cmd}\\s+([^;&|]+)`, 'g');
  for (const m of unquoted.matchAll(re)) {
    const tokens = m[1].trim().split(/\s+/).filter(t => !t.startsWith('-'));
    if (tokens.length > 0) targets.add(tokens[tokens.length - 1]);
  }
}

// git checkout <ref> -- <paths> (use unquoted for consistency)
const checkoutMatch = unquoted.match(/\bgit\s+(?:checkout|restore)\s+.*--\s+(.+?)(?:[;&|]|$)/);
if (checkoutMatch) {
  for (const t of checkoutMatch[1].split(/\s+/).filter(Boolean)) targets.add(t);
}
// Fallback: git checkout/restore <ref> <path> without -- separator.
// Treat all non-flag tokens after the ref as potential file paths.
// Defense-in-depth: post-bash delta check catches any missed writes.
if (!checkoutMatch) {
  const coFallback = unquoted.match(/\bgit\s+(?:checkout|restore)\s+\S+\s+((?:[^\s;&|]+\s*)+)(?:[;&|]|$)/);
  if (coFallback) {
    for (const t of coFallback[1].split(/\s+/).filter(Boolean)) {
      if (!t.startsWith('-')) targets.add(t);
    }
  }
}

// dd of=<file>
for (const m of unquoted.matchAll(/\bdd\b[^;&|]*\bof=([^\s;&|]+)/g)) {
  targets.add(m[1]);
}

// curl -o <file> / curl --output <file> / curl --output=<file>
for (const m of unquoted.matchAll(/\bcurl\b[^;&|]*(?:-o\s+|--output[\s=])([^\s;&|]+)/g)) {
  targets.add(m[1]);
}

// wget -O <file> / wget --output-document=<file>
for (const m of unquoted.matchAll(/\bwget\b[^;&|]*(?:-O\s+|--output-document[\s=])([^\s;&|]+)/g)) {
  targets.add(m[1]);
}

// rsync: last non-flag argument is the destination
for (const m of unquoted.matchAll(/\brsync\s+([^;&|]+)/g)) {
  const tokens = m[1].trim().split(/\s+/).filter(t => !t.startsWith('-'));
  if (tokens.length >= 2) targets.add(tokens[tokens.length - 1]);
}

// Gate each target
for (let t of targets) {
  t = t.replace(/^["']|["']$/g, '');
  if (!t) continue;
  if (/^\/(tmp|dev|var\/tmp)\//.test(t)) continue;

  // Cross-feature and audit-log protection (mirrors post-bash hardening)
  const absT = path.resolve(repo, t);
  const relT = path.relative(repo, absT);
  const featPrefix = path.join('workspace', 'features') + path.sep;
  if (relT.startsWith(featPrefix)) {
    const parts = relT.split(path.sep);
    if (parts.length >= 3 && parts[2] !== slug && parts[2] !== 'done') {
      process.stderr.write(`YOLO bash gate: cross-feature write to '${t}' blocked (active feature: '${slug}').\n`);
      auditLog(repo, 'block', 'pre-bash', slug, t, 'cross-feature');
      process.exit(2);
    }
  }
  if (relT === path.join('workspace', '.audit.log')) {
    process.stderr.write('Blocked: command writes to audit log via redirect.\n');
    auditLog(repo, 'block', 'pre-bash', slug, t, 'tamper-audit-log-redirect');
    process.exit(2);
  }

  if (!isPathInScope(featureFile, t, repo)) {
    process.stderr.write(`YOLO bash gate: command writes to '${t}' outside plan scope for feature '${slug}'.\n`);
    if (process.env.YOLO_BYPASS === '1') {
      process.stderr.write('YOLO bash gate: bypass honored (YOLO_BYPASS=1)\n');
      auditLog(repo, 'bypass', 'pre-bash', slug, t, command.slice(0, 200));
      process.exit(0);
    }
    auditLog(repo, 'block', 'pre-bash', slug, t, command.slice(0, 200));
    process.exit(2);
  }
}

process.exit(0);
