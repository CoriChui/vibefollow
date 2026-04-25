#!/usr/bin/env node
'use strict';

// Generates .claude/yolo/scripts/.hashes — a JSON file mapping each hook/library
// script to its SHA-256 hash. Verified at session start by hook-session-start.js
// to detect unauthorized tampering.
//
// Run this script whenever a hook script is legitimately updated.
// See framework-plan.md §5.5.4.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const scriptsDir = path.dirname(__filename);
const TRACKED = [
  'yolo.js',
  'hook-pre-bash.js',
  'hook-pre-write.js',
  'hook-post-bash.js',
  'hook-session-start.js',
];

function sha256(file) {
  const data = fs.readFileSync(file);
  return 'sha256:' + crypto.createHash('sha256').update(data).digest('hex');
}

const hashes = {};
for (const name of TRACKED) {
  const p = path.join(scriptsDir, name);
  if (!fs.existsSync(p)) {
    process.stderr.write(`Warning: tracked script ${name} not found; skipping.\n`);
    continue;
  }
  hashes[name] = sha256(p);
}

const outPath = path.join(scriptsDir, '.hashes');
fs.writeFileSync(outPath, JSON.stringify(hashes, null, 2) + '\n');
console.log(`Wrote ${Object.keys(hashes).length} hashes to ${outPath}`);
