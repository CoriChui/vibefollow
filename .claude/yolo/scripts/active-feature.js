#!/usr/bin/env node
'use strict';

const { getActiveFeature, getCurrentPhase } = require('./yolo');

const args = process.argv.slice(2);
let repo = '.';
let format = 'plain';

let slugOnly = false;
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--repo') {
    if (!args[i + 1]) { process.stderr.write('Error: --repo requires a path\n'); process.exit(1); }
    repo = args[++i]; continue;
  }
  if (args[i] === '--format') {
    if (!args[i + 1]) { process.stderr.write('Error: --format requires a value\n'); process.exit(1); }
    format = args[++i]; continue;
  }
  if (args[i] === '--slug-only') { slugOnly = true; continue; }
}

const slug = getActiveFeature(repo);

if (slugOnly && format !== 'plain') {
  process.stderr.write('Warning: --slug-only takes precedence over --format\n');
}
if (format !== 'plain' && format !== 'status') {
  process.stderr.write(`Error: --format must be 'plain' or 'status', got '${format}'\n`);
  process.exit(1);
}

if (!slug) process.exit(0);

const phase = getCurrentPhase(repo) || 'plan';

if (slugOnly) {
  process.stdout.write(`${slug}\n`);
} else if (format === 'status') {
  process.stdout.write(`yolo: ${slug} · ${phase}\n`);
} else {
  process.stdout.write(`${slug} ${phase}\n`);
}
