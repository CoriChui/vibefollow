#!/usr/bin/env node
'use strict';

// Validates an initiative's feature DAG. Checks: cycle-free, every feature
// referenced in depends_on exists, slugs unique, requirement IDs (if declared
// in addresses:) reference existing requirement IDs in the sibling requirements.md.

const fs = require('fs');
const path = require('path');

// Minimal YAML parser sufficient for the decomposition agent's output shape.
// We deliberately avoid a js-yaml dependency. For richer YAML, this will need
// upgrading to the real library.
function parseMinimal(yamlText) {
  const features = [];
  let current = null;
  let inFeaturesSection = false;
  for (const rawLine of yamlText.split('\n')) {
    const line = rawLine.replace(/#.*$/, '').trimEnd();
    if (!line) continue;
    if (/^features:/.test(line)) { inFeaturesSection = true; continue; }
    if (inFeaturesSection && /^\S/.test(line) && !line.startsWith('-')) { inFeaturesSection = false; }
    if (!inFeaturesSection) continue;
    const newFeatureMatch = line.match(/^\s*-\s+slug:\s*(\S+)/);
    if (newFeatureMatch) {
      if (current) features.push(current);
      current = { slug: newFeatureMatch[1], depends_on: [], addresses: [] };
      continue;
    }
    if (!current) continue;
    const kv = line.match(/^\s+(\w+):\s*(.*)$/);
    if (!kv) continue;
    const [, key, value] = kv;
    if (key === 'depends_on' || key === 'addresses') {
      if (value.trim().startsWith('[')) {
        const inner = value.trim().replace(/^\[/, '').replace(/\]$/, '').trim();
        current[key] = inner ? inner.split(',').map(s => s.trim()) : [];
      } else {
        current[`_${key}_multiline`] = true;
      }
    } else if (key === 'purpose') current.purpose = value.replace(/^["']|["']$/g, '');
    else if (key === 'estimated_tasks') current.estimated_tasks = parseInt(value, 10);
  }
  if (current) features.push(current);
  return { features };
}

function detectCycles(features) {
  const graph = new Map(features.map(f => [f.slug, f.depends_on || []]));
  const visiting = new Set();
  const visited = new Set();
  const cycles = [];
  function dfs(node, path) {
    if (visiting.has(node)) {
      const idx = path.indexOf(node);
      cycles.push(path.slice(idx).concat(node));
      return;
    }
    if (visited.has(node)) return;
    visiting.add(node);
    for (const dep of graph.get(node) || []) dfs(dep, path.concat(node));
    visiting.delete(node);
    visited.add(node);
  }
  for (const slug of graph.keys()) dfs(slug, []);
  return cycles;
}

function validate(yamlFile, options = {}) {
  const content = fs.readFileSync(yamlFile, 'utf8');
  const parsed = parseMinimal(content);
  const errors = [];

  // Uniqueness
  const slugs = new Set();
  for (const f of parsed.features) {
    if (slugs.has(f.slug)) errors.push(`Duplicate feature slug: ${f.slug}`);
    slugs.add(f.slug);
  }

  // Dependencies resolve
  for (const f of parsed.features) {
    for (const dep of f.depends_on || []) {
      if (!slugs.has(dep)) errors.push(`Feature '${f.slug}' depends on non-existent '${dep}'`);
    }
  }

  // Cycles
  const cycles = detectCycles(parsed.features);
  for (const c of cycles) errors.push(`Cycle detected: ${c.join(' → ')}`);

  // Requirements cross-check (if requirements_file option given)
  if (options.requirements_file && fs.existsSync(options.requirements_file)) {
    const reqContent = fs.readFileSync(options.requirements_file, 'utf8');
    const reqIds = new Set();
    for (const line of reqContent.split('\n')) {
      const m = line.match(/^\|\s*([a-z][a-z0-9-]*\.r\d+)\s*\|/);
      if (m) reqIds.add(m[1]);
    }
    for (const f of parsed.features) {
      for (const addr of f.addresses || []) {
        if (!reqIds.has(addr)) {
          errors.push(`Feature '${f.slug}' addresses non-existent requirement '${addr}'`);
        }
      }
    }
  }

  return { ok: errors.length === 0, errors, features: parsed.features };
}

module.exports = { validate, detectCycles, parseMinimal };

if (require.main === module) {
  const args = process.argv.slice(2);
  let yamlFile = '', reqFile = '';
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--requirements') reqFile = args[++i];
    else if (!yamlFile) yamlFile = args[i];
  }
  if (!yamlFile) {
    process.stderr.write('Usage: validate-dag.js <dag-file.yml> [--requirements <requirements.md>]\n');
    process.exit(1);
  }
  const result = validate(yamlFile, { requirements_file: reqFile });
  if (result.ok) {
    console.log(`DAG OK (${result.features.length} features).`);
    process.exit(0);
  }
  console.error('DAG validation failed:');
  for (const e of result.errors) console.error(`  ${e}`);
  process.exit(1);
}
