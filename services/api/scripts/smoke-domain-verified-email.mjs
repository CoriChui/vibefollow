/**
 * End-to-end smoke for the domain-verified email path.
 *
 * Loads .env, constructs the real DomainVerifiedNotifierService against the
 * real PostmarkApiClient + EMAIL_FROM_FALLBACK, and sends a single email to
 * the founder. Verifies Postmark accepts the send and returns a MessageID.
 *
 * Pulls founder + project + domain rows from the live DB so the email reads
 * like a true verification confirmation rather than a synthetic blob.
 */

import fs from 'node:fs';
import path from 'node:path';

for (const line of fs.readFileSync(path.resolve(import.meta.dirname, '..', '.env'), 'utf-8').split('\n')) {
  if (!line || line.startsWith('#') || !line.includes('=')) continue;
  const idx = line.indexOf('=');
  const k = line.slice(0, idx).trim();
  let v = line.slice(idx + 1).trim();
  if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
  if (!(k in process.env)) process.env[k] = v;
}

import { PrismaClient } from '@prisma/client';
import { DomainVerifiedNotifierService } from '../dist/modules/email-domains/domain-verified-notifier.service.js';
import { PostmarkApiClient } from '../dist/modules/email-domains/clients/postmark-api.client.js';

function makeConfig() {
  return {
    get(key) {
      return process.env[key];
    },
  };
}

const prisma = new PrismaClient();
try {
  const row = await prisma.domain.findFirstOrThrow({
    select: {
      id: true,
      name: true,
      dkimVerified: true,
      dkimVerifiedAt: true,
      project: {
        select: {
          name: true,
          founder: { select: { email: true, name: true } },
        },
      },
    },
  });
  console.log('Target row:', JSON.stringify(row, null, 2));

  const postmark = new PostmarkApiClient(makeConfig());
  const notifier = new DomainVerifiedNotifierService(postmark, makeConfig());

  const result = await notifier.notify({
    founderEmail: row.project.founder.email,
    founderName: row.project.founder.name,
    domainName: row.name,
    projectName: row.project.name,
  });

  if (result) {
    console.log('OK — notifier dispatched. Check Postmark Activity for delivery.');
  } else {
    console.log('FAIL — notifier returned false. Check the logger output above.');
    process.exit(1);
  }
} finally {
  await prisma.$disconnect();
}
