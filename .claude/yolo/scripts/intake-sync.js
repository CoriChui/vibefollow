#!/usr/bin/env node
'use strict';

// Intake directory change detector. Runs at prompt boundaries and on-demand.
// Compares current intake file hashes against the initiative's .manifest.json
// and returns a structured diff. Orchestrator uses this to propose sync.
// See framework-plan.md §5.9.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const DEFAULT_MAX_WALL_MS = 500;
const DEFAULT_SKIP_SIZE_BYTES = 10 * 1024 * 1024; // skip full-hash on files > 10 MB

function sha256File(filePath) {
  const data = fs.readFileSync(filePath);
  return 'sha256:' + crypto.createHash('sha256').update(data).digest('hex');
}

function sha256Stat(filePath, stat) {
  // For very large files, hash (path + size + mtime) rather than content.
  const h = crypto.createHash('sha256');
  h.update(filePath);
  h.update('\0');
  h.update(String(stat.size));
  h.update('\0');
  h.update(stat.mtime.toISOString());
  return 'stat-sha256:' + h.digest('hex');
}

function loadManifest(manifestPath) {
  if (!fs.existsSync(manifestPath)) return { rev: 0, self_hash: '', entries: {} };
  try { return JSON.parse(fs.readFileSync(manifestPath, 'utf8')); }
  catch { return { rev: 0, self_hash: '', entries: {} }; }
}

function walkIntake(dir) {
  const out = [];
  const stack = [dir];
  while (stack.length) {
    const cur = stack.pop();
    if (!fs.existsSync(cur)) continue;
    for (const name of fs.readdirSync(cur)) {
      if (name === '.manifest.json' || name.startsWith('.')) continue;
      const full = path.join(cur, name);
      const stat = fs.statSync(full);
      if (stat.isDirectory()) stack.push(full);
      else out.push({ path: full, stat });
    }
  }
  return out;
}

function sync(initiativeDir, options = {}) {
  const maxWall = options.maxWallMs || DEFAULT_MAX_WALL_MS;
  const skipSize = options.skipSizeBytes || DEFAULT_SKIP_SIZE_BYTES;
  const startTime = Date.now();
  const intakeDir = path.join(initiativeDir, 'intake');
  if (!fs.existsSync(intakeDir)) return { ok: true, exists: false, diff: null };

  const manifestPath = path.join(intakeDir, '.manifest.json');
  const manifest = loadManifest(manifestPath);
  const files = walkIntake(intakeDir);

  const added = [], changed = [], unchanged = [];
  const seen = new Set();
  let partial = false;

  for (const { path: fullPath, stat } of files) {
    if (Date.now() - startTime > maxWall) { partial = true; break; }
    const rel = path.relative(intakeDir, fullPath);
    seen.add(rel);

    const entry = manifest.entries[rel];
    // Fast path: mtime + size unchanged → skip rehash.
    if (entry && entry.size === stat.size && entry.mtime === stat.mtime.toISOString()) {
      unchanged.push(rel);
      continue;
    }

    // Hash (or stat-hash for large files).
    const hash = stat.size > skipSize ? sha256Stat(fullPath, stat) : sha256File(fullPath);
    if (!entry) added.push({ path: rel, hash, size: stat.size });
    else if (entry.hash !== hash) changed.push({ path: rel, hash, size: stat.size, oldHash: entry.hash });
    else unchanged.push(rel);
  }

  const removed = Object.keys(manifest.entries).filter(p => !seen.has(p));

  const hasChanges = added.length > 0 || changed.length > 0 || removed.length > 0;
  return {
    ok: true,
    exists: true,
    partial,
    rev: manifest.rev,
    diff: hasChanges ? { added, changed, removed, unchanged } : null,
    unchanged_count: unchanged.length,
  };
}

function writeManifest(initiativeDir, syncResult, requirementMap = {}) {
  const intakeDir = path.join(initiativeDir, 'intake');
  const manifestPath = path.join(intakeDir, '.manifest.json');
  const old = loadManifest(manifestPath);
  const entries = { ...old.entries };

  // Apply additions and changes
  for (const a of syncResult.diff?.added || []) {
    entries[a.path] = {
      hash: a.hash,
      mtime: fs.statSync(path.join(intakeDir, a.path)).mtime.toISOString(),
      size: a.size,
      last_synced: new Date().toISOString(),
      requirement_ids: requirementMap[a.path] || [],
    };
  }
  for (const c of syncResult.diff?.changed || []) {
    entries[c.path] = {
      hash: c.hash,
      mtime: fs.statSync(path.join(intakeDir, c.path)).mtime.toISOString(),
      size: c.size,
      last_synced: new Date().toISOString(),
      requirement_ids: requirementMap[c.path] || entries[c.path]?.requirement_ids || [],
    };
  }
  for (const r of syncResult.diff?.removed || []) delete entries[r];

  const newManifest = {
    rev: (old.rev || 0) + 1,
    self_hash: '',
    entries,
  };
  const serialized = JSON.stringify(newManifest, null, 2);
  newManifest.self_hash = 'sha256:' + crypto.createHash('sha256').update(serialized).digest('hex');
  fs.writeFileSync(manifestPath, JSON.stringify(newManifest, null, 2) + '\n', { mode: 0o600 });
  return newManifest;
}

module.exports = { sync, writeManifest, loadManifest };

if (require.main === module) {
  const args = process.argv.slice(2);
  if (args.length === 0) {
    process.stderr.write('Usage: intake-sync.js <initiative-dir>\n');
    process.exit(1);
  }
  const result = sync(args[0]);
  console.log(JSON.stringify(result, null, 2));
  process.exit(0);
}
