#!/usr/bin/env node
'use strict';

// Validates a requirements.md table. Runs as pre-write check when the file
// is edited, and on-demand via /yolo:doctor. See framework-plan.md §5.8.

const fs = require('fs');
const path = require('path');

const VALID_STATUSES = ['open', 'addressed', 'deferred', 'out-of-scope', 'withdrawn', 'source-removed'];
// 'superseded-by:<ID>' validated separately.

// Legal transitions: from → {to: required-fields}
const TRANSITIONS = {
  '(new)': { 'open': [] },
  'open': {
    'addressed': ['Addressed by', 'Verification'],
    'deferred': ['Notes'],
    'out-of-scope': ['Notes'],
    'withdrawn': ['Notes'],
    'superseded-by': [],
    'source-removed': [],
  },
  'addressed': {
    'open': [], // regression detected
  },
};

function parseTable(content) {
  const lines = content.split('\n');
  const rows = [];
  let inTable = false;
  let headers = [];
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed.startsWith('|')) continue;
    const cells = trimmed.split('|').slice(1, -1).map(c => c.trim());
    if (!inTable) {
      headers = cells;
      inTable = true;
      continue;
    }
    if (cells.every(c => /^-+$/.test(c))) continue; // separator row
    const row = {};
    for (let i = 0; i < headers.length; i++) row[headers[i]] = cells[i] || '';
    rows.push(row);
  }
  return { headers, rows };
}

function validate(file, options = {}) {
  const content = fs.readFileSync(file, 'utf8');
  const { rows } = parseTable(content);
  const errors = [];

  // Track IDs for uniqueness and supersession resolution.
  const ids = new Set();
  const idToStatus = new Map();

  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    const rowNum = i + 2; // header + separator = first data row is row 3 in file
    const id = row['ID'] || '';
    const status = row['Status'] || '';
    const notes = row['Notes'] || '';
    const addressed = row['Addressed by'] || '';
    const verification = row['Verification'] || '';

    // ID format: <slug>.r<N>
    if (!/^[a-z][a-z0-9-]*\.r\d+$/.test(id)) {
      errors.push(`Row ${rowNum}: invalid ID format '${id}' (expected <initiative-slug>.r<N>)`);
      continue;
    }
    if (ids.has(id)) errors.push(`Row ${rowNum}: duplicate ID '${id}'`);
    ids.add(id);
    idToStatus.set(id, status);

    // Status validation
    let statusKind = status.toLowerCase();
    let supersededBy = null;
    if (statusKind.startsWith('superseded-by:')) {
      supersededBy = statusKind.substring('superseded-by:'.length).trim();
      statusKind = 'superseded-by';
    }
    if (!VALID_STATUSES.includes(statusKind) && statusKind !== 'superseded-by') {
      errors.push(`Row ${rowNum} (${id}): invalid status '${status}'`);
    }

    // Required fields for specific statuses
    if (statusKind === 'addressed') {
      if (!addressed.trim() || addressed.trim() === '—' || addressed === '-') {
        errors.push(`Row ${rowNum} (${id}): 'addressed' requires non-empty 'Addressed by'`);
      }
      if (!verification.trim() || verification.trim() === '—' || verification === '-') {
        errors.push(`Row ${rowNum} (${id}): 'addressed' requires non-empty 'Verification'`);
      }
    }
    if (['deferred', 'out-of-scope', 'withdrawn'].includes(statusKind)) {
      if (!notes.trim() || notes.trim() === '—' || notes === '-') {
        errors.push(`Row ${rowNum} (${id}): '${statusKind}' requires non-empty 'Notes'`);
      }
    }

    // Source ref required
    const sourceRef = row['Source ref'] || '';
    if (!sourceRef.trim() || sourceRef.trim() === '—') {
      if (statusKind !== 'withdrawn' && statusKind !== 'source-removed') {
        errors.push(`Row ${rowNum} (${id}): 'Source ref' must be non-empty`);
      }
    }
  }

  // Second pass: validate superseded-by references (after all IDs known).
  for (const row of rows) {
    const id = row['ID'] || '';
    const status = (row['Status'] || '').toLowerCase();
    if (status.startsWith('superseded-by:')) {
      const target = status.substring('superseded-by:'.length).trim();
      if (target === id) errors.push(`Row with ID ${id}: self-referencing superseded-by`);
      if (!ids.has(target)) errors.push(`Row with ID ${id}: superseded-by points to non-existent ID '${target}'`);
      else {
        const targetStatus = (idToStatus.get(target) || '').toLowerCase();
        if (targetStatus.startsWith('superseded-by:')) {
          const targetTarget = targetStatus.substring('superseded-by:'.length).trim();
          if (targetTarget === id) errors.push(`Row with ID ${id}: circular supersession with ${target}`);
        }
      }
    }
  }

  return { ok: errors.length === 0, errors };
}

module.exports = { validate, parseTable };

if (require.main === module) {
  const args = process.argv.slice(2);
  if (args.length === 0) {
    process.stderr.write('Usage: validate-requirements.js <file>\n');
    process.exit(1);
  }
  const result = validate(args[0]);
  if (result.ok) {
    console.log('Requirements OK.');
    process.exit(0);
  }
  console.error('Requirements validation failed:');
  for (const e of result.errors) console.error(`  ${e}`);
  process.exit(1);
}
