// Global int-suite safety guard.
//
// On 2026-05-14 the int suite was run against the dev database and one
// of the specs' cleanAll() helpers wiped every project + founder row.
// There's no WAL archiving on the local pgvector volume, so the data is
// gone for good.
//
// This guard runs once per int-test process and refuses to start if
// DATABASE_URL does not unambiguously point at a test database. The
// test patterns we accept:
//   - URL contains '_test' (e.g. ai_revenue_manager_test_db)
//   - URL ends with '/test'
//
// To run the int suite, point DATABASE_URL at a dedicated test database
// — never the dev one. Set DATABASE_URL=postgresql://…/ai_revenue_manager_test_db
// (or similar) before invoking pnpm test:int.

process.env.TZ = 'UTC';

const dbUrl = process.env.DATABASE_URL || '';
const isTestDb = /_test|test_db|\/test$/.test(dbUrl);

if (!isTestDb) {
  const masked = dbUrl.replace(/\/\/[^@]*@/, '//***@');
  // eslint-disable-next-line no-console
  console.error(
    '\n──────────────────────────────────────────────────────────────────\n' +
      'INT-TEST SAFETY GUARD — REFUSING TO RUN.\n\n' +
      'Several int specs do unfiltered prisma.project.deleteMany() etc.\n' +
      'as test cleanup. Running them against a dev/prod database wipes\n' +
      'real data and there is no WAL archiving on the local pgvector\n' +
      'volume.\n\n' +
      `DATABASE_URL is currently: ${masked || '(unset)'}\n\n` +
      'Accepted patterns: contains "_test", "test_db", or ends "/test".\n' +
      'Point DATABASE_URL at a dedicated test database before re-running.\n' +
      '──────────────────────────────────────────────────────────────────\n',
  );
  // Throw rather than process.exit so the failure shows up in jest output.
  throw new Error(
    'jest-int.setup.cjs: DATABASE_URL does not look like a test DB — aborting',
  );
}
