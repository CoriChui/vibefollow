#!/usr/bin/env node
'use strict';

const { execSync } = require('child_process');
const fs = require('fs');
const { parseFrontmatter } = require('./yolo');

function parseJsonArray(raw) {
  if (!raw) return [];
  raw = raw.trim();
  if (!raw) return [];
  // Try parsing as-is first (already a JSON array)
  try { return JSON.parse(raw); } catch {}
  // Try wrapping in brackets
  try { return JSON.parse(`[${raw}]`); } catch {}
  // Fallback: single unquoted command (no comma splitting to avoid breaking commands with commas)
  return [raw];
}

const args = process.argv.slice(2);
let featureFile = '', workdir = '.', tailLines = 200, timeout = 300000;
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--repo' || args[i] === '--workdir') { workdir = args[++i]; continue; }
  if (args[i] === '--tail') { tailLines = parseInt(args[++i], 10); continue; }
  if (args[i] === '--timeout') { timeout = parseInt(args[++i], 10); continue; }
  if (args[i].startsWith('-')) { process.stderr.write(`Error: unknown arg '${args[i]}'\n`); process.exit(1); }
  if (!featureFile) featureFile = args[i];
}

if (!featureFile) { process.stderr.write('Usage: run-tests.js <feature-file> [--repo <path>] [--tail <N>]\n'); process.exit(1); }
if (!fs.existsSync(featureFile)) { process.stderr.write(`Error: file not found: ${featureFile}\n`); process.exit(1); }

const lintCmds = parseJsonArray(parseFrontmatter(featureFile, 'lint_commands'));
const testCmds = parseJsonArray(parseFrontmatter(featureFile, 'test_commands'));
let overall = 0;

function runCmd(label, cmd) {
  process.stdout.write(`=== ${label}: ${cmd} ===\n`);
  try {
    const out = execSync(cmd, { cwd: workdir, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'], timeout, killSignal: 'SIGKILL' });
    const lines = out.split('\n');
    process.stdout.write(lines.length > tailLines ? `[output truncated to last ${tailLines} lines]\n` + lines.slice(-tailLines).join('\n') + '\n' : out);
    process.stdout.write('=== Exit code: 0 ===\n\n');
  } catch (e) {
    process.stdout.write(e.stdout || '');
    process.stderr.write(e.stderr || '');
    process.stdout.write(`=== Exit code: ${e.status || 1} ===\n\n`);
    overall = 1;
  }
}

if (lintCmds.length === 0 && testCmds.length === 0) {
  process.stderr.write('WARNING: no lint or test commands configured in feature file frontmatter.\n');
  process.exit(1);
}
for (const cmd of lintCmds) runCmd('LINT', cmd);
for (const cmd of testCmds) runCmd('TEST', cmd);
process.exit(overall);
