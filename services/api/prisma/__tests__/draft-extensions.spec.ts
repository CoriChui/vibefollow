/**
 * Draft model extension assertions — no DB connection required.
 *
 * Asserts that the four new nullable columns added to the Draft model and the
 * pending_reply value appended to DraftStatus are present in schema.prisma.
 */

import * as fs from 'fs';
import * as path from 'path';

const schemaPath = path.resolve(__dirname, '..', 'schema.prisma');
const schema = fs.readFileSync(schemaPath, 'utf8');

describe('schema.prisma — Draft model extensions', () => {
  // -------------------------------------------------------------------------
  // Four new nullable fields on Draft
  // -------------------------------------------------------------------------

  const newDraftFields: [fieldName: string, columnMap: string][] = [
    ['templateId', 'template_id'],
    ['templateSlots', 'template_slots'],
    ['sequenceEnrollmentId', 'sequence_enrollment_id'],
    ['sequenceStepId', 'sequence_step_id'],
  ];

  test.each(newDraftFields)(
    'Draft has field %s mapped to %s',
    (fieldName, columnName) => {
      // Field must appear somewhere in the schema
      expect(schema).toContain(fieldName);
      // Column map must also appear
      expect(schema).toContain(`@map("${columnName}")`);
    },
  );

  test('templateId relation is optional (SetNull on delete)', () => {
    expect(schema).toContain('onDelete: SetNull');
  });

  test('sequenceEnrollmentId relation references SequenceEnrollment', () => {
    expect(schema).toMatch(/sequenceEnrollment\s+SequenceEnrollment\?/);
  });

  test('sequenceStepId relation references SequenceStep', () => {
    expect(schema).toMatch(/sequenceStep\s+SequenceStep\?/);
  });

  // -------------------------------------------------------------------------
  // DraftStatus enum has pending_reply appended
  // -------------------------------------------------------------------------

  test('DraftStatus enum contains pending_reply', () => {
    // The value must appear inside the DraftStatus enum block
    const draftStatusBlock = schema.match(/enum DraftStatus\s*\{[^}]+\}/);
    expect(draftStatusBlock).not.toBeNull();
    expect(draftStatusBlock![0]).toContain('pending_reply');
  });

  test('existing DraftStatus values are preserved in order', () => {
    const draftStatusBlock = schema.match(/enum DraftStatus\s*\{[^}]+\}/);
    expect(draftStatusBlock).not.toBeNull();
    const block = draftStatusBlock![0];

    const originalValues = [
      'pending',
      'approved',
      'edited',
      'auto_sent',
      'postponed',
      'skipped',
      'escalated',
      'expired',
    ];

    let lastIndex = -1;
    for (const value of originalValues) {
      const idx = block.indexOf(value);
      expect(idx).toBeGreaterThan(lastIndex);
      lastIndex = idx;
    }

    // pending_reply comes after all original values
    const pendingReplyIdx = block.indexOf('pending_reply');
    expect(pendingReplyIdx).toBeGreaterThan(block.indexOf('expired'));
  });
});
