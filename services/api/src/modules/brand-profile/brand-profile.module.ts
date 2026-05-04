import { Module } from '@nestjs/common';
import { BrandProfileService } from './brand-profile.service.js';

/**
 * BrandProfileModule — captures visual + voice DNA of the founder's landing page.
 *
 * Three-source pipeline:
 *   1. DOM extract  — palette + typography from raw HTML (this task)
 *   2. Vision pass  — claude-haiku-4-5 (task 2)
 *   3. Voice pass   — claude-haiku-4-5 (task 2)
 *
 * PrismaService is provided globally via PrismaModule (@Global), so it does
 * not need to be listed in imports here.
 */
@Module({
  providers: [BrandProfileService],
  exports: [BrandProfileService],
})
export class BrandProfileModule {}
