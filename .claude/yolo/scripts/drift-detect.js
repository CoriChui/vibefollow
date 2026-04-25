#!/usr/bin/env node
'use strict';

// Pattern detector for drift log. Reads the last N entries from merged.log
// and identifies clusters of edits sharing a common path prefix (monorepo-safe:
// prefix must have ≥2 path segments and not match the workspace root).
// Produces a JSON result structure consumed by the orchestrator to propose
// retrospective-feature formalization. 30-min debounce per cluster.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { driftDir } = require('./drift-append');
const { compact } = require('./drift-compact');

const WINDOW = 100;              // last N entries considered
const MIN_CLUSTER_SIZE = 5;      // minimum entries to form a cluster
const MIN_PREFIX_DEPTH = 2;      // prefix must have ≥2 path segments
const DEBOUNCE_MS = 30 * 60 * 1000; // 30 min

function detect(repoRoot) {
  if (!repoRoot) repoRoot = process.env.CLAUDE_PROJECT_DIR || process.cwd();
  compact(repoRoot); // ensure merged.log is up-to-date
  const mergedFile = path.join(driftDir(repoRoot), 'merged.log');
  if (!fs.existsSync(mergedFile)) return { clusters: [], total: 0 };
  const content = fs.readFileSync(mergedFile, 'utf8');
  const lines = content.split('\n').filter(Boolean).slice(-WINDOW);

  // Extract (timestamp, path) pairs from each line.
  const entries = lines.map(l => {
    const fields = l.split('\t');
    return { ts: fields[0], feature: fields[2], path: fields[4] };
  }).filter(e => e.path && e.path !== '-');

  // Group by path prefix at depth >= MIN_PREFIX_DEPTH.
  // For each entry, generate all candidate prefixes at depth 2, 3, …, up to full dir.
  const prefixCount = new Map();
  const prefixEntries = new Map();
  for (const entry of entries) {
    const parts = entry.path.split(/[\/\\]/).filter(Boolean);
    if (parts.length <= MIN_PREFIX_DEPTH) continue;
    // Candidate prefixes: at depth d = MIN_PREFIX_DEPTH ... parts.length - 1 (exclude filename)
    for (let d = MIN_PREFIX_DEPTH; d < parts.length; d++) {
      const prefix = parts.slice(0, d).join('/');
      prefixCount.set(prefix, (prefixCount.get(prefix) || 0) + 1);
      if (!prefixEntries.has(prefix)) prefixEntries.set(prefix, []);
      prefixEntries.get(prefix).push(entry);
    }
  }

  // Select clusters: prefixes with count >= MIN_CLUSTER_SIZE.
  // Prefer most-specific (deepest) prefix when parent and child both qualify.
  const candidates = [...prefixCount.entries()]
    .filter(([, n]) => n >= MIN_CLUSTER_SIZE)
    .sort((a, b) => {
      // Deeper prefix first; then by count desc
      const da = a[0].split('/').length, db = b[0].split('/').length;
      if (da !== db) return db - da;
      return b[1] - a[1];
    });

  // Collapse: if cluster X is a prefix of cluster Y, keep Y only.
  const kept = [];
  for (const [prefix, count] of candidates) {
    if (kept.some(([p]) => p.startsWith(prefix + '/'))) continue;
    kept.push([prefix, count]);
  }

  // Debounce: check debounce-state file.
  const debounceFile = path.join(driftDir(repoRoot), '.debounce.json');
  let state = {};
  try { if (fs.existsSync(debounceFile)) state = JSON.parse(fs.readFileSync(debounceFile, 'utf8')); } catch {}
  const now = Date.now();

  const clusters = [];
  for (const [prefix, count] of kept) {
    const key = crypto.createHash('sha256').update(prefix).digest('hex').slice(0, 12);
    const last = state[key] || 0;
    const suppressed = (now - last) < DEBOUNCE_MS && count < (state[`${key}:size`] || 0) * 1.5;
    if (!suppressed) {
      clusters.push({
        prefix,
        count,
        entries: prefixEntries.get(prefix).slice(-count),
        suppressed: false,
      });
      // Update debounce record.
      state[key] = now;
      state[`${key}:size`] = count;
    } else {
      clusters.push({ prefix, count, suppressed: true });
    }
  }

  try { fs.writeFileSync(debounceFile, JSON.stringify(state, null, 2), { mode: 0o600 }); } catch {}

  return { clusters, total: entries.length };
}

module.exports = { detect };

if (require.main === module) {
  const repo = process.env.CLAUDE_PROJECT_DIR || process.cwd();
  const result = detect(repo);
  if (result.clusters.length === 0) {
    console.log(`No drift clusters (${result.total} entries in window).`);
    process.exit(0);
  }
  for (const c of result.clusters) {
    if (c.suppressed) {
      console.log(`  [debounced] ${c.prefix} (${c.count} entries; recently surfaced)`);
    } else {
      console.log(`  [cluster]   ${c.prefix} (${c.count} entries)`);
    }
  }
}
