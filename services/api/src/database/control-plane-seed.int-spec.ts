import { execSync } from 'child_process';
import { PrismaClient } from '@prisma/client';

// Auto-skip when DATABASE_URL does not point to a local Postgres instance.
const dbUrl = process.env['DATABASE_URL'];
const isLocalDb =
  typeof dbUrl === 'string' && (dbUrl.includes('localhost') || dbUrl.includes('127.0.0.1'));

const describeOrSkip = dbUrl && isLocalDb ? describe : describe.skip;

// Seed SQL fragments — mirrors what is appended to migration.sql.
// Kept in sync by design: if the migration changes, this test must change too.
const SEED_BRAND_PROFILES = `
  INSERT INTO brand_profiles (
    id, project_id, palette, typography, voice_tokens,
    raw_snapshot, captured_from_url, captured_at, created_at, updated_at
  )
  SELECT
    gen_random_uuid(),
    p.id,
    '{"accent":"#3B82F6","background":"#FFFFFF","text":"#111827"}'::jsonb,
    '{"family":"system-ui, sans-serif","baseSize":"16px"}'::jsonb,
    '{"tone":"professional","samples":[]}'::jsonb,
    NULL, NULL, NULL,
    NOW(), NOW()
  FROM projects p
  WHERE NOT EXISTS (
    SELECT 1 FROM brand_profiles bp WHERE bp.project_id = p.id
  )
`;

const SEED_TEMPLATES = `
  INSERT INTO templates (
    id, project_id, name, status, is_default, brand_profile_id,
    brand_snapshot, slot_defaults, mjml_skeleton, created_at, updated_at
  )
  SELECT
    gen_random_uuid(),
    p.id,
    'Default plain',
    'active',
    true,
    (SELECT id FROM brand_profiles WHERE project_id = p.id),
    '{}'::jsonb,
    '{"subject":"","body":""}'::jsonb,
    '<mjml><mj-body><mj-section><mj-column><mj-text>{{body}}</mj-text></mj-column></mj-section></mj-body></mjml>',
    NOW(), NOW()
  FROM projects p
  WHERE NOT EXISTS (
    SELECT 1 FROM templates t WHERE t.project_id = p.id AND t.is_default = true
  )
`;

const SEED_TRIGGER_RULE_CONFIGS = `
  INSERT INTO trigger_rule_configs (
    id, project_id, kind, enabled, priority,
    predicate_json, template_id, audience_id, created_at, updated_at
  )
  SELECT
    gen_random_uuid(),
    p.id,
    rules.kind::trigger_rule_kind,
    true,
    rules.priority,
    '{}'::jsonb,
    NULL, NULL,
    NOW(), NOW()
  FROM projects p
  CROSS JOIN (VALUES
    ('welcome', 1),
    ('onboarding_stall', 2),
    ('activation_nudge', 3),
    ('conversion_push', 4),
    ('trial_expiring', 5),
    ('at_risk_winback', 6),
    ('payment_failed', 7),
    ('churned_reactivation', 8)
  ) AS rules(kind, priority)
  WHERE NOT EXISTS (
    SELECT 1 FROM trigger_rule_configs trc
    WHERE trc.project_id = p.id AND trc.kind = rules.kind::trigger_rule_kind
  )
`;

/** Run all three seed SQL fragments in order against the current DB. */
async function runSeed(prisma: PrismaClient): Promise<void> {
  await prisma.$executeRawUnsafe(SEED_BRAND_PROFILES);
  await prisma.$executeRawUnsafe(SEED_TEMPLATES);
  await prisma.$executeRawUnsafe(SEED_TRIGGER_RULE_CONFIGS);
}

describeOrSkip('control-plane seed (integration)', () => {
  let prisma: PrismaClient;
  let founderId: string;
  let projectId: string;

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
    // Clean up in FK-safe order: children before parents.
    await prisma.triggerRuleConfig.deleteMany();
    await prisma.sequenceEnrollment.deleteMany();
    await prisma.sequenceStep.deleteMany();
    await prisma.sequence.deleteMany();
    await prisma.draft.deleteMany();
    await prisma.template.deleteMany();
    await prisma.brandProfile.deleteMany();
    await prisma.audience.deleteMany();
    await prisma.triggerRuleRun.deleteMany();
    await prisma.setting.deleteMany();
    await prisma.knowledgeChunk.deleteMany();
    await prisma.knowledgeSource.deleteMany();
    await prisma.keyAction.deleteMany();
    await prisma.event.deleteMany();
    await prisma.trackedUser.deleteMany();
    await prisma.apiKey.deleteMany();
    await prisma.productFacts.deleteMany();
    await prisma.project.deleteMany();
    await prisma.founder.deleteMany();

    // Arrange: one synthetic founder + project
    const founder = await prisma.founder.create({
      data: { email: 'control-plane-seed-test@example.com' },
    });
    founderId = founder.id;

    const project = await prisma.project.create({
      data: { founderId, name: 'Seed Integration Test Project', timezone: 'UTC' },
    });
    projectId = project.id;
  });

  afterEach(async () => {
    await prisma.triggerRuleConfig.deleteMany();
    await prisma.sequenceEnrollment.deleteMany();
    await prisma.sequenceStep.deleteMany();
    await prisma.sequence.deleteMany();
    await prisma.draft.deleteMany();
    await prisma.template.deleteMany();
    await prisma.brandProfile.deleteMany();
    await prisma.audience.deleteMany();
    await prisma.triggerRuleRun.deleteMany();
    await prisma.setting.deleteMany();
    await prisma.knowledgeChunk.deleteMany();
    await prisma.knowledgeSource.deleteMany();
    await prisma.keyAction.deleteMany();
    await prisma.event.deleteMany();
    await prisma.trackedUser.deleteMany();
    await prisma.apiKey.deleteMany();
    await prisma.productFacts.deleteMany();
    await prisma.project.deleteMany();
    await prisma.founder.deleteMany();
  });

  it('seeds 1 BrandProfile, 1 default Template, 8 TriggerRuleConfig per existing project', async () => {
    await runSeed(prisma);

    expect(await prisma.brandProfile.count({ where: { projectId } })).toBe(1);
    expect(await prisma.template.count({ where: { projectId, isDefault: true } })).toBe(1);
    expect(await prisma.triggerRuleConfig.count({ where: { projectId } })).toBe(8);
  });

  it("default Template's brandProfileId matches the project's BrandProfile.id", async () => {
    await runSeed(prisma);

    const tpl = await prisma.template.findFirst({ where: { projectId, isDefault: true } });
    const bp = await prisma.brandProfile.findFirst({ where: { projectId } });

    expect(tpl).not.toBeNull();
    expect(bp).not.toBeNull();
    expect(tpl!.brandProfileId).toBe(bp!.id);
  });

  it('8 trigger_rule_configs ordered by priority ASC match the rules/index.ts list', async () => {
    await runSeed(prisma);

    const rules = await prisma.triggerRuleConfig.findMany({
      where: { projectId },
      orderBy: { priority: 'asc' },
    });

    expect(rules.map((r) => r.kind)).toEqual([
      'welcome',
      'onboarding_stall',
      'activation_nudge',
      'conversion_push',
      'trial_expiring',
      'at_risk_winback',
      'payment_failed',
      'churned_reactivation',
    ]);

    // Priorities are 1-indexed in lock-step with position
    expect(rules.map((r) => r.priority)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
  });

  it('re-running the seed SQL inserts zero duplicates (idempotency)', async () => {
    // Apply seed twice
    await runSeed(prisma);
    await runSeed(prisma);

    const counts = {
      bp: await prisma.brandProfile.count({ where: { projectId } }),
      tpl: await prisma.template.count({ where: { projectId } }),
      trc: await prisma.triggerRuleConfig.count({ where: { projectId } }),
    };

    expect(counts).toEqual({ bp: 1, tpl: 1, trc: 8 });
  });
});
