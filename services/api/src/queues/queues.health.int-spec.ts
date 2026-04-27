import { Test, TestingModule } from '@nestjs/testing';
import { ConfigModule } from '@nestjs/config';
import { parseEnv } from '@ai-revenue-manager/shared';
import { QueuesModule } from './queues.module.js';
import { QueuesHealth } from './queues.health.js';

const redisUrl = process.env['REDIS_URL'];
const isLocalRedis =
  redisUrl !== undefined && (redisUrl.includes('localhost') || redisUrl.includes('127.0.0.1'));

const describeOrSkip = isLocalRedis ? describe : describe.skip;

describeOrSkip('QueuesHealth integration', () => {
  let moduleRef: TestingModule;
  let queuesHealth: QueuesHealth;

  beforeAll(async () => {
    moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          validate: (config: Record<string, unknown>) => parseEnv(config),
        }),
        QueuesModule,
      ],
    }).compile();

    queuesHealth = moduleRef.get(QueuesHealth);
  });

  afterAll(async () => {
    await moduleRef.close();
  });

  it('all three queues report ready: true', async () => {
    const results = await queuesHealth.ping();
    expect(results).toHaveLength(3);
    for (const result of results) {
      expect(result.ready).toBe(true);
      expect(typeof result.lag_ms).toBe('number');
    }
  });
});
