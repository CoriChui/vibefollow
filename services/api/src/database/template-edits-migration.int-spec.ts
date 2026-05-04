/**
 * Integration spec: TemplateEdit table + TemplateVersion.parentVersionId
 *
 * Requires a live DB with the 20260504190000_template_edits_and_lineage
 * migration applied. Auto-skips when DATABASE_URL does not point to a local
 * Postgres instance.
 */

import { PrismaClient } from '@prisma/client';

const dbUrl = process.env['DATABASE_URL'];
const isLocalDb =
  typeof dbUrl === 'string' && (dbUrl.includes('localhost') || dbUrl.includes('127.0.0.1'));

const describeOrSkip = dbUrl && isLocalDb ? describe : describe.skip;

describeOrSkip('TemplateEdit migration (integration)', () => {
  let prisma: PrismaClient;
  let founderId: string;
  let projectId: string;
  let templateId: string;

  beforeAll(async () => {
    prisma = new PrismaClient();
    await prisma.$connect();
  });

  afterAll(async () => {
    await prisma?.$disconnect();
  });

  beforeEach(async () => {
    // Clean up in FK-safe order: children before parents.
    await prisma.templateEdit.deleteMany();
    await prisma.templateVersion.deleteMany();
    await prisma.template.deleteMany();
    await prisma.brandProfile.deleteMany();
    await prisma.agentAction.deleteMany();
    await prisma.chatSession.deleteMany();
    await prisma.project.deleteMany();
    await prisma.founder.deleteMany();

    // Arrange: one founder + project + brand profile + template
    const founder = await prisma.founder.create({
      data: { email: `template-edits-test-${Date.now()}@example.com` },
    });
    founderId = founder.id;

    const project = await prisma.project.create({
      data: { founderId, name: 'Template Edits Test Project', timezone: 'UTC' },
    });
    projectId = project.id;

    const brandProfile = await prisma.brandProfile.create({
      data: {
        projectId,
        palette: {},
        typography: {},
        voiceTokens: {},
      },
    });

    const template = await prisma.template.create({
      data: {
        projectId,
        name: 'Test Template',
        brandProfileId: brandProfile.id,
        brandSnapshot: {},
        slotDefaults: {},
        mjmlSkeleton: '<mjml></mjml>',
      },
    });
    templateId = template.id;
  });

  afterEach(async () => {
    await prisma.templateEdit.deleteMany();
    await prisma.templateVersion.deleteMany();
    await prisma.template.deleteMany();
    await prisma.brandProfile.deleteMany();
    await prisma.agentAction.deleteMany();
    await prisma.chatSession.deleteMany();
    await prisma.project.deleteMany();
    await prisma.founder.deleteMany();
  });

  it('inserts v1 (parentVersionId=null) + v2 (parentVersionId=v1.id) → v1.children includes v2', async () => {
    const v1 = await prisma.templateVersion.create({
      data: {
        templateId,
        version: 1,
        snapshot: { skeleton: 'minimal', tokens: {} },
        createdById: founderId,
        parentVersionId: null,
      },
    });

    const v2 = await prisma.templateVersion.create({
      data: {
        templateId,
        version: 2,
        snapshot: { skeleton: 'minimal', tokens: { primary: '#FF0000' } },
        createdById: founderId,
        parentVersionId: v1.id,
      },
    });

    const v1WithChildren = await prisma.templateVersion.findUniqueOrThrow({
      where: { id: v1.id },
      include: { children: true },
    });

    expect(v1WithChildren.children).toHaveLength(1);
    expect(v1WithChildren.children[0]?.id).toBe(v2.id);
    expect(v2.parentVersionId).toBe(v1.id);
  });

  it('cascade-deletes Template → versions and edits are removed', async () => {
    const v1 = await prisma.templateVersion.create({
      data: {
        templateId,
        version: 1,
        snapshot: {},
        createdById: founderId,
      },
    });

    await prisma.templateEdit.create({
      data: {
        templateId,
        versionId: v1.id,
        founderId,
        kind: 'brand_patch',
        patchJson: { delta: { primary: '#FF0000' } },
      },
    });

    // Deleting the template should cascade to versions and edits.
    await prisma.template.delete({ where: { id: templateId } });

    const versionsLeft = await prisma.templateVersion.count({ where: { templateId } });
    const editsLeft = await prisma.templateEdit.count({ where: { templateId } });

    expect(versionsLeft).toBe(0);
    expect(editsLeft).toBe(0);
  });

  it('inserts TemplateEdit kind=brand_patch → template.edits[0].kind === brand_patch', async () => {
    const v1 = await prisma.templateVersion.create({
      data: {
        templateId,
        version: 1,
        snapshot: {},
        createdById: founderId,
      },
    });

    await prisma.templateEdit.create({
      data: {
        templateId,
        versionId: v1.id,
        founderId,
        kind: 'brand_patch',
        patchJson: { delta: { primary: '#00FF00' } },
        rationale: 'warmer palette',
      },
    });

    const templateWithEdits = await prisma.template.findUniqueOrThrow({
      where: { id: templateId },
      include: { edits: true },
    });

    expect(templateWithEdits.edits).toHaveLength(1);
    expect(templateWithEdits.edits[0]?.kind).toBe('brand_patch');
    expect(templateWithEdits.edits[0]?.rationale).toBe('warmer palette');
  });

  it('rejects an arbitrary kind value not in the enum (db constraint)', async () => {
    const v1 = await prisma.templateVersion.create({
      data: {
        templateId,
        version: 1,
        snapshot: {},
      },
    });

    // Prisma enforces the enum at the type level; bypass via raw SQL to test DB constraint.
    await expect(
      prisma.$executeRawUnsafe(
        `INSERT INTO template_edits
           (id, template_id, version_id, founder_id, kind, patch_json)
         VALUES (gen_random_uuid(), $1, $2, $3, 'invalid_kind'::text::template_edit_kind, '{}')`,
        templateId,
        v1.id,
        founderId,
      ),
    ).rejects.toThrow();
  });

  it('slot_patch and skeleton_swap kinds are accepted', async () => {
    const v1 = await prisma.templateVersion.create({
      data: { templateId, version: 1, snapshot: {} },
    });
    const v2 = await prisma.templateVersion.create({
      data: { templateId, version: 2, snapshot: {}, parentVersionId: v1.id },
    });

    await prisma.templateEdit.create({
      data: {
        templateId,
        versionId: v1.id,
        founderId,
        kind: 'slot_patch',
        patchJson: { maxWordsRatio: 0.7 },
      },
    });

    await prisma.templateEdit.create({
      data: {
        templateId,
        versionId: v2.id,
        parentVersionId: v1.id,
        founderId,
        kind: 'skeleton_swap',
        patchJson: { skeleton: 'editorial' },
      },
    });

    const edits = await prisma.templateEdit.findMany({
      where: { templateId },
      orderBy: { createdAt: 'asc' },
    });

    expect(edits).toHaveLength(2);
    expect(edits[0]?.kind).toBe('slot_patch');
    expect(edits[1]?.kind).toBe('skeleton_swap');
  });

  it('revert kind is accepted and parentVersionId links to prior version', async () => {
    const v1 = await prisma.templateVersion.create({
      data: { templateId, version: 1, snapshot: { skeleton: 'minimal' } },
    });
    const v2 = await prisma.templateVersion.create({
      data: { templateId, version: 2, snapshot: { skeleton: 'editorial' }, parentVersionId: v1.id },
    });
    // v3 = revert to v1 snapshot
    const v3 = await prisma.templateVersion.create({
      data: { templateId, version: 3, snapshot: { skeleton: 'minimal' }, parentVersionId: v2.id },
    });

    const revertEdit = await prisma.templateEdit.create({
      data: {
        templateId,
        versionId: v3.id,
        parentVersionId: v2.id,
        founderId,
        kind: 'revert',
        patchJson: { targetVersionId: v1.id },
      },
    });

    expect(revertEdit.kind).toBe('revert');
    expect(revertEdit.parentVersionId).toBe(v2.id);
    expect(revertEdit.versionId).toBe(v3.id);
  });
});
