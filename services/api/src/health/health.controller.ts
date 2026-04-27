import { Controller, Get } from '@nestjs/common';
import { Public } from '../modules/auth/decorators/public.decorator.js';

@Public()
@Controller('health')
export class HealthController {
  @Get()
  check() {
    return {
      status: 'ok',
      uptime_s: process.uptime(),
      version: process.env['npm_package_version'] ?? '0.0.0',
    };
  }
}
