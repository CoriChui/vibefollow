#!/usr/bin/env node
'use strict';

// Verifies the hash chain of per-session drift shards. Reports any chain break
// (line where prev8 does not match SHA-256 of preceding line + body).
// Exit codes: 0 = all chains valid, 1 = at least one break detected.

const fs = require('fs');
const path = require('path');
const { driftDir, hashChainPrefix } = require('./drift-append');

function verifyShard(file) {
  const content = fs.readFileSync(file, 'utf8');
  const lines = content.split('\n').filter(Boolean);
  const breaks = [];
  let prev = '';
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const fields = line.split('\t');
    if (fields.length !== 7) {
      breaks.push({ line: i + 1, reason: `malformed: ${fields.length} fields` });
      prev = line;
      continue;
    }
    const body = fields.slice(0, 6).join('\t');
    const expectedHash = fields[6];
    const actualHash = hashChainPrefix(prev, body);
    if (expectedHash !== actualHash) {
      breaks.push({ line: i + 1, reason: `hash mismatch: expected ${actualHash}, got ${expectedHash}` });
    }
    prev = line;
  }
  return breaks;
}

function verify(repoRoot) {
  if (!repoRoot) repoRoot = process.env.CLAUDE_PROJECT_DIR || process.cwd();
  const dir = driftDir(repoRoot);
  if (!fs.existsSync(dir)) return { ok: true, shards: [], totalBreaks: 0 };
  const shards = fs.readdirSync(dir).filter(f => f.endsWith('.log') && f !== 'merged.log');
  const results = [];
  for (const shard of shards) {
    const breaks = verifyShard(path.join(dir, shard));
    results.push({ shard, breaks });
  }
  const totalBreaks = results.reduce((n, r) => n + r.breaks.length, 0);
  return { ok: totalBreaks === 0, shards: results, totalBreaks };
}

module.exports = { verify };

if (require.main === module) {
  const repo = process.env.CLAUDE_PROJECT_DIR || process.cwd();
  const result = verify(repo);
  if (result.shards.length === 0) {
    console.log('No drift shards to verify.');
    process.exit(0);
  }
  for (const r of result.shards) {
    if (r.breaks.length === 0) console.log(`  [ok] ${r.shard} (chain valid)`);
    else {
      console.log(`  [break] ${r.shard}:`);
      for (const b of r.breaks) console.log(`    line ${b.line}: ${b.reason}`);
    }
  }
  console.log(`\n${result.ok ? 'Chain valid' : `${result.totalBreaks} break(s) detected`}`);
  process.exit(result.ok ? 0 : 1);
}
