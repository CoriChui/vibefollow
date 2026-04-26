import { execSync } from 'child_process';
import { Client, QueryResult } from 'pg';

const dbUrl = process.env['DATABASE_URL'];
const isLocalDb =
  typeof dbUrl === 'string' && (dbUrl.includes('localhost') || dbUrl.includes('127.0.0.1'));

const describeOrSkip = dbUrl && isLocalDb ? describe : describe.skip;

describeOrSkip('Prisma integration (requires local DATABASE_URL)', () => {
  let client: Client;

  beforeAll(async () => {
    execSync('pnpm --filter @ai-revenue-manager/api db:migrate:deploy', {
      stdio: 'inherit',
      cwd: process.cwd(),
    });

    client = new Client({ connectionString: dbUrl });
    await client.connect();
  });

  afterAll(async () => {
    await client?.end();
  });

  it('vector extension is installed', async () => {
    const result: QueryResult<{ extname: string }> = await client.query(
      "SELECT extname FROM pg_extension WHERE extname = 'vector'",
    );
    expect(result.rows).toHaveLength(1);
    expect(result.rows[0].extname).toBe('vector');
  });

  it('can create and drop a vector(1536) column without error', async () => {
    await client.query('CREATE SCHEMA IF NOT EXISTS int_test_tmp');
    await client.query(`
      CREATE TABLE int_test_tmp.vec_test (
        id SERIAL PRIMARY KEY,
        embedding vector(1536)
      )
    `);
    await client.query('DROP TABLE int_test_tmp.vec_test');
    await client.query('DROP SCHEMA int_test_tmp');
  });
});
