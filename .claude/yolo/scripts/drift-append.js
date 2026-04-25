'use strict';

// Drift log appender: per-session shards, hash-chain integrity, 10 MB rotation,
// secret redaction. See framework-plan.md §5.10.
//
// Each line format:
//   <iso-ts> TAB <sid> TAB <feature|-> TAB <tool> TAB <rel-path> TAB <summary> TAB <prev8>
//
// Where <prev8> is the first 8 chars of SHA-256(prev_line || '\n' || current_body).
// The first line of a new shard carries the previous shard's last <prev8> in the
// first field after genesis marker (if rotated).
//
// Exported: append(repoRoot, entry) where entry = {feature, tool, target, summary}.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { redact } = require('./redact');

const SHARD_MAX_BYTES = 10 * 1024 * 1024; // 10 MB

function driftDir(repoRoot) {
  return path.join(repoRoot, '.claude', 'yolo', 'state', 'drift');
}

function sessionId() {
  return process.env.CLAUDE_SESSION_ID || `${process.ppid || process.pid}`;
}

function sanitize(s) {
  if (!s) return '';
  return String(s).replace(/[\t\n\r]/g, ' ').slice(0, 200);
}

function hashChainPrefix(prevLine, bodyWithoutHash) {
  const h = crypto.createHash('sha256');
  h.update(prevLine || '');
  h.update('\n');
  h.update(bodyWithoutHash);
  return h.digest('hex').slice(0, 8);
}

function latestShardPath(dir, sid) {
  if (!fs.existsSync(dir)) return null;
  const files = fs.readdirSync(dir)
    .filter(f => f.startsWith(`session-${sid}.log`) && !f.endsWith('.gz'));
  if (files.length === 0) return null;
  // The active shard is the one without a numeric suffix.
  return path.join(dir, `session-${sid}.log`);
}

function readLastLine(file) {
  if (!fs.existsSync(file)) return '';
  const stat = fs.statSync(file);
  if (stat.size === 0) return '';
  const fd = fs.openSync(file, 'r');
  try {
    // Read up to last 4 KB and find the last newline.
    const chunkSize = Math.min(4096, stat.size);
    const buf = Buffer.alloc(chunkSize);
    fs.readSync(fd, buf, 0, chunkSize, Math.max(0, stat.size - chunkSize));
    const text = buf.toString('utf8');
    const trimmed = text.replace(/\n$/, '');
    const idx = trimmed.lastIndexOf('\n');
    return idx === -1 ? trimmed : trimmed.substring(idx + 1);
  } finally {
    fs.closeSync(fd);
  }
}

function rotateIfNeeded(file) {
  if (!fs.existsSync(file)) return false;
  const stat = fs.statSync(file);
  if (stat.size < SHARD_MAX_BYTES) return false;
  // Find next available .N suffix.
  const dir = path.dirname(file);
  const base = path.basename(file);
  let n = 1;
  while (fs.existsSync(path.join(dir, `${base}.${n}`))) n++;
  const rotated = path.join(dir, `${base}.${n}`);
  fs.renameSync(file, rotated);
  // Compute prev-shard hash tail for continuity.
  const lastLine = (() => {
    try {
      const content = fs.readFileSync(rotated, 'utf8');
      const trimmed = content.replace(/\n$/, '');
      const idx = trimmed.lastIndexOf('\n');
      return idx === -1 ? trimmed : trimmed.substring(idx + 1);
    } catch { return ''; }
  })();
  // Write genesis marker as the first line of the new shard.
  const fields = lastLine.split('\t');
  const prev8 = fields.length > 0 ? (fields[fields.length - 1] || 'genesis') : 'genesis';
  const genesisTs = new Date().toISOString();
  const genesisBody = [genesisTs, 'rotation', '-', 'genesis', `prev=${base}.${n}`, `carrying-prev8=${prev8}`].join('\t');
  const genesisHash = hashChainPrefix('', genesisBody);
  fs.writeFileSync(file, genesisBody + '\t' + genesisHash + '\n', { mode: 0o600 });
  return true;
}

function append(repoRoot, entry) {
  if (!repoRoot) repoRoot = process.env.CLAUDE_PROJECT_DIR || process.cwd();
  try {
    const dir = driftDir(repoRoot);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });

    const sid = sessionId();
    const file = path.join(dir, `session-${sid}.log`);
    rotateIfNeeded(file);

    const ts = new Date().toISOString();
    const relTarget = entry.target
      ? path.relative(repoRoot, path.resolve(repoRoot, entry.target))
      : '';

    // Redact each field defensively.
    const body = [
      ts,
      sanitize(sid),
      sanitize(entry.feature || '-'),
      sanitize(entry.tool || 'unknown'),
      redact(sanitize(relTarget)),
      redact(sanitize(entry.summary || 'write')),
    ].join('\t');

    const prev = readLastLine(file);
    const prev8 = hashChainPrefix(prev, body);
    const line = body + '\t' + prev8 + '\n';

    fs.appendFileSync(file, line, { mode: 0o600 });
    return true;
  } catch (e) {
    // Best-effort; drift log is not critical path. Log to stderr for diagnostics.
    try { process.stderr.write(`YOLO drift-append error: ${e.message}\n`); } catch {}
    return false;
  }
}

module.exports = { append, driftDir, hashChainPrefix, SHARD_MAX_BYTES };

// Self-test when run directly.
if (require.main === module) {
  const os = require('os');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'drift-test-'));
  process.on('exit', () => { try { require('child_process').execSync(`rm -rf "${tmp}"`); } catch {} });

  const { execSync } = require('child_process');
  execSync('git init -q -b main', { cwd: tmp });
  execSync('git config user.email t@t.t && git config user.name t', { cwd: tmp });
  fs.writeFileSync(path.join(tmp, 'x'), 'x');
  execSync('git add . && git commit -q -m seed', { cwd: tmp });

  let pass = 0, fail = 0;

  // Test 1: basic append
  append(tmp, { feature: 'test', tool: 'Edit', target: 'src/foo.ts', summary: 'edit' });
  append(tmp, { feature: 'test', tool: 'Write', target: 'src/bar.ts', summary: 'create' });
  const shardFile = path.join(driftDir(tmp), `session-${process.ppid || process.pid}.log`);
  const content = fs.readFileSync(shardFile, 'utf8');
  const driftLines = content.split('\n').filter(Boolean);
  if (driftLines.length === 2) { pass++; console.log('  PASS: two appends produced two lines'); }
  else { fail++; console.log(`  FAIL: expected 2 lines, got ${driftLines.length}`); }

  // Test 2: hash chain non-trivial (each line has hash)
  const allHaveHash = driftLines.every(l => l.split('\t').length === 7 && /^[0-9a-f]{8}$/.test(l.split('\t')[6]));
  if (allHaveHash) { pass++; console.log('  PASS: every line has 8-char hex hash'); }
  else { fail++; console.log('  FAIL: not every line has a valid hash'); }

  // Test 3: secret redacted
  append(tmp, { feature: 'test', tool: 'Edit', target: 'x', summary: 'edit sk_live_abc123def456ghi789jkl012mno345' });
  const afterSecret = fs.readFileSync(shardFile, 'utf8').split('\n').filter(Boolean);
  if (afterSecret[2] && afterSecret[2].includes('[REDACTED:STRIPE_LIVE_KEY]')) { pass++; console.log('  PASS: secret redacted'); }
  else { fail++; console.log(`  FAIL: secret not redacted: ${afterSecret[2]}`); }

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail > 0 ? 1 : 0);
}
