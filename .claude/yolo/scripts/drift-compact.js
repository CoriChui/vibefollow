#!/usr/bin/env node
'use strict';

// Merges per-session drift shards into a single merged.log sorted by timestamp.
// Invoked by /yolo:drift, /yolo:doctor, and drift-detect.js. Does NOT rewrite
// shards — merged.log is derived.

const fs = require('fs');
const path = require('path');
const { driftDir } = require('./drift-append');

function compact(repoRoot) {
  if (!repoRoot) repoRoot = process.env.CLAUDE_PROJECT_DIR || process.cwd();
  const dir = driftDir(repoRoot);
  if (!fs.existsSync(dir)) return '';
  const shards = fs.readdirSync(dir).filter(f => f.endsWith('.log') && f !== 'merged.log');
  const allLines = [];
  for (const shard of shards) {
    const content = fs.readFileSync(path.join(dir, shard), 'utf8');
    for (const line of content.split('\n')) {
      if (!line) continue;
      allLines.push(line);
    }
  }
  // Sort by timestamp (first TAB-separated field).
  allLines.sort((a, b) => {
    const ta = a.split('\t')[0];
    const tb = b.split('\t')[0];
    return ta < tb ? -1 : ta > tb ? 1 : 0;
  });
  const merged = allLines.join('\n') + (allLines.length ? '\n' : '');
  fs.writeFileSync(path.join(dir, 'merged.log'), merged, { mode: 0o600 });
  return merged;
}

module.exports = { compact };

if (require.main === module) {
  const repo = process.env.CLAUDE_PROJECT_DIR || process.cwd();
  const result = compact(repo);
  const lines = result.split('\n').filter(Boolean);
  console.log(`merged ${lines.length} drift entries into ${path.join(driftDir(repo), 'merged.log')}`);
}
