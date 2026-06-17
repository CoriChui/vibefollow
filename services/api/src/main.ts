import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { ValidationPipe } from '@nestjs/common';
import { Logger } from 'nestjs-pino';
import cookieParser from 'cookie-parser';
import { parseEnv } from '@ai-revenue-manager/shared';
import { AppModule } from './app.module.js';
import { EnvelopeInterceptor } from './common/envelope.interceptor.js';
import { HttpErrorFilter } from './common/http-error.filter.js';

async function bootstrap() {
  const env = parseEnv(process.env);

  // `rawBody: true` exposes the raw request body on `req.rawBody` (Buffer)
  // alongside the parsed JSON body. Required by the Stripe webhook endpoint
  // (services/api/src/modules/billing/billing.controller.ts) which verifies
  // the Stripe-Signature header against the unmodified payload.
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    bufferLogs: true,
    rawBody: true,
  });

  app.useLogger(app.get(Logger));
  app.set('trust proxy', true);
  // CORS — allow the configured frontend origin (and the Cloudflare tunnel host
  // for tunnel-fronted dev) to send cookies (arm_session) and Bearer tokens.
  app.enableCors({
    origin: [
      env.FRONTEND_URL,
      // Public demo subdomain (try.vibefollow.com) — served cross-origin from the API.
      env.DEMO_PUBLIC_URL_BASE,
      'https://aifollowups.kaonstudio.uk',
      'http://localhost:50220',
    ].filter((o): o is string => Boolean(o)),
    credentials: true,
  });
  app.setGlobalPrefix('api');
  app.use(cookieParser());
  app.useGlobalPipes(
    new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
  );
  app.useGlobalInterceptors(new EnvelopeInterceptor());
  app.useGlobalFilters(new HttpErrorFilter());

  await app.listen(env.PORT);
}

void bootstrap();
