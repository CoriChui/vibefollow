import { execSync } from 'child_process';
import { PrismaClient } from '@prisma/client';

const dbUrl = process.env['DATABASE_URL'];
const isLocalDb =
  typeof dbUrl === 'string' && (dbUrl.includes('localhost') || dbUrl.includes('127.0.0.1'));

const describeOrSkip = dbUrl && isLocalDb ? describe : describe.skip;

describeOrSkip(
  'KnowledgeSource + KnowledgeChunk schema integration (requires local DATABASE_URL)',
  () => {
    let prisma: PrismaClient;
    let founderId: string;
    let projectId: string;
    let altProjectId: string;

    beforeAll(async () => {
      execSync('pnpm --filter @ai-revenue-manager/api db:migrate:deploy', {
        stdio: 'inherit',
        cwd: process.cwd(),
      });

      prisma = new PrismaClient();
      await prisma.$connect();
    });

    afterAll(async () => {
      await prisma?.$disconnect();
    });

    beforeEach(async () => {
      // Clean up in FK-safe order before each test
      await prisma.knowledgeChunk.deleteMany();
      await prisma.knowledgeSource.deleteMany();
      await prisma.keyAction.deleteMany();
      await prisma.event.deleteMany();
      await prisma.trackedUser.deleteMany();
      await prisma.apiKey.deleteMany();
      await prisma.project.deleteMany();
      await prisma.founder.deleteMany();

      // Create base founder + two projects for each test
      const founder = await prisma.founder.create({
        data: { email: 'kb-schema-test@example.com' },
      });
      founderId = founder.id;

      const project = await prisma.project.create({
        data: { founderId, name: 'KB Test Project', timezone: 'UTC' },
      });
      projectId = project.id;

      const altProject = await prisma.project.create({
        data: { founderId, name: 'KB Alt Project', timezone: 'UTC' },
      });
      altProjectId = altProject.id;
    });

    afterEach(async () => {
      // Final clean-up in FK-safe order
      await prisma.knowledgeChunk.deleteMany();
      await prisma.knowledgeSource.deleteMany();
      await prisma.keyAction.deleteMany();
      await prisma.event.deleteMany();
      await prisma.trackedUser.deleteMany();
      await prisma.apiKey.deleteMany();
      await prisma.project.deleteMany();
      await prisma.founder.deleteMany();
    });

    it('inserts a KnowledgeSource (URL type) and verifies defaults (status=client_added, createdAt set, uuid v4)', async () => {
      const source = await prisma.knowledgeSource.create({
        data: {
          projectId,
          type: 'url',
          url: 'https://example.com/docs',
          title: 'Example Docs',
        },
      });

      expect(source.id).toMatch(
        /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
      );
      expect(source.status).toBe('client_added');
      expect(source.type).toBe('url');
      expect(source.projectId).toBe(projectId);
      expect(source.createdAt).not.toBeNull();
      expect(source.updatedAt).not.toBeNull();
      expect(source.url).toBe('https://example.com/docs');
      expect(source.title).toBe('Example Docs');
      expect(source.filename).toBeNull();
      expect(source.mimeType).toBeNull();
    });

    it('inserts a KnowledgeSource with status=auto_imported', async () => {
      const source = await prisma.knowledgeSource.create({
        data: {
          projectId,
          type: 'url',
          status: 'auto_imported',
          url: 'https://example.com',
        },
      });

      expect(source.status).toBe('auto_imported');
    });

    it('inserts a KnowledgeSource with status=stale', async () => {
      const source = await prisma.knowledgeSource.create({
        data: {
          projectId,
          type: 'text',
          status: 'stale',
        },
      });

      expect(source.status).toBe('stale');
    });

    it('inserts a KnowledgeChunk belonging to a KnowledgeSource and verifies defaults (tokenCount=0, position=0)', async () => {
      const source = await prisma.knowledgeSource.create({
        data: { projectId, type: 'text' },
      });

      const chunk = await prisma.knowledgeChunk.create({
        data: {
          projectId,
          sourceId: source.id,
          content: 'This is the first chunk of text content.',
        },
      });

      expect(chunk.id).toMatch(
        /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
      );
      expect(chunk.projectId).toBe(projectId);
      expect(chunk.sourceId).toBe(source.id);
      expect(chunk.content).toBe('This is the first chunk of text content.');
      expect(chunk.tokenCount).toBe(0);
      expect(chunk.position).toBe(0);
      expect(chunk.createdAt).not.toBeNull();
    });

    it('inserts a KnowledgeChunk with explicit tokenCount and position', async () => {
      const source = await prisma.knowledgeSource.create({
        data: { projectId, type: 'url', url: 'https://example.com/pricing' },
      });

      const chunk = await prisma.knowledgeChunk.create({
        data: {
          projectId,
          sourceId: source.id,
          content: 'Pricing tier details here.',
          tokenCount: 512,
          position: 3,
        },
      });

      expect(chunk.tokenCount).toBe(512);
      expect(chunk.position).toBe(3);
    });

    it('cascades ON DELETE from Project → KnowledgeSource → KnowledgeChunk', async () => {
      const source = await prisma.knowledgeSource.create({
        data: { projectId, type: 'text' },
      });

      await prisma.knowledgeChunk.createMany({
        data: [
          { projectId, sourceId: source.id, content: 'chunk 1' },
          { projectId, sourceId: source.id, content: 'chunk 2' },
        ],
      });

      // Deleting the project should cascade to source and then chunks
      await prisma.project.delete({ where: { id: projectId } });

      const remainingSources = await prisma.knowledgeSource.findMany({ where: { projectId } });
      expect(remainingSources).toHaveLength(0);

      const remainingChunks = await prisma.knowledgeChunk.findMany({ where: { projectId } });
      expect(remainingChunks).toHaveLength(0);
    });

    it('cascades ON DELETE from KnowledgeSource → KnowledgeChunk when source is deleted directly', async () => {
      const source = await prisma.knowledgeSource.create({
        data: { projectId, type: 'file', filename: 'spec.pdf', mimeType: 'application/pdf' },
      });

      await prisma.knowledgeChunk.createMany({
        data: [
          { projectId, sourceId: source.id, content: 'chunk A', position: 0 },
          { projectId, sourceId: source.id, content: 'chunk B', position: 1 },
        ],
      });

      await prisma.knowledgeSource.delete({ where: { id: source.id } });

      const remaining = await prisma.knowledgeChunk.findMany({ where: { sourceId: source.id } });
      expect(remaining).toHaveLength(0);
    });

    it('allows KnowledgeSources from different projects to exist independently', async () => {
      const sourceA = await prisma.knowledgeSource.create({
        data: { projectId, type: 'url', url: 'https://a.example.com' },
      });

      const sourceB = await prisma.knowledgeSource.create({
        data: { projectId: altProjectId, type: 'url', url: 'https://b.example.com' },
      });

      expect(sourceA.projectId).toBe(projectId);
      expect(sourceB.projectId).toBe(altProjectId);

      const allSources = await prisma.knowledgeSource.findMany();
      expect(allSources).toHaveLength(2);
    });

    it('inserts a KnowledgeSource with file type and stores filename + mimeType', async () => {
      const source = await prisma.knowledgeSource.create({
        data: {
          projectId,
          type: 'file',
          filename: 'product-spec.pdf',
          mimeType: 'application/pdf',
        },
      });

      expect(source.type).toBe('file');
      expect(source.filename).toBe('product-spec.pdf');
      expect(source.mimeType).toBe('application/pdf');
      expect(source.url).toBeNull();
    });
  },
);
