'use strict';

// Secret redactor for drift log entries and any other framework-written strings.
// Applied before append to prevent secrets from leaking into logs.
// See framework-plan.md §5.10.5.

// Redaction patterns. Order matters — more specific first.
const PATTERNS = [
  // AWS access keys
  [/\bAKIA[0-9A-Z]{16}\b/g, 'AWS_ACCESS_KEY'],
  [/\bASIA[0-9A-Z]{16}\b/g, 'AWS_TEMP_KEY'],
  // AWS secret-style (40 base64ish chars; likely false positives — leave off for now)
  // Stripe
  [/\bsk_live_[A-Za-z0-9]{16,}\b/g, 'STRIPE_LIVE_KEY'],
  [/\bpk_live_[A-Za-z0-9]{16,}\b/g, 'STRIPE_LIVE_PUBKEY'],
  [/\brk_live_[A-Za-z0-9]{16,}\b/g, 'STRIPE_LIVE_RESTRICTED'],
  [/\bsk_test_[A-Za-z0-9]{16,}\b/g, 'STRIPE_TEST_KEY'],
  [/\bwhsec_[A-Za-z0-9]{16,}\b/g, 'STRIPE_WEBHOOK_SECRET'],
  // GitHub
  [/\bghp_[A-Za-z0-9]{36,}\b/g, 'GITHUB_PAT'],
  [/\bgho_[A-Za-z0-9]{36,}\b/g, 'GITHUB_OAUTH'],
  [/\bghs_[A-Za-z0-9]{36,}\b/g, 'GITHUB_SERVER_TOKEN'],
  [/\bghu_[A-Za-z0-9]{36,}\b/g, 'GITHUB_USER_TOKEN'],
  [/\bghr_[A-Za-z0-9]{36,}\b/g, 'GITHUB_REFRESH'],
  // GitLab
  [/\bglpat-[A-Za-z0-9_-]{20,}\b/g, 'GITLAB_PAT'],
  // Slack
  [/\bxox[baprs]-[A-Za-z0-9-]{10,}\b/g, 'SLACK_TOKEN'],
  // OpenAI / Anthropic
  [/\bsk-proj-[A-Za-z0-9_-]{32,}\b/g, 'OPENAI_PROJECT_KEY'],
  [/\bsk-[A-Za-z0-9]{48}\b/g, 'OPENAI_KEY'],
  [/\bsk-ant-[A-Za-z0-9_-]{32,}\b/g, 'ANTHROPIC_KEY'],
  // Generic JWT (three base64url segments joined by dots)
  [/\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g, 'JWT'],
  // PEM-style blocks
  [/-----BEGIN (?:RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----[\s\S]*?-----END (?:RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----/g, 'PRIVATE_KEY_PEM'],
  // Bearer tokens in URLs or Authorization headers (conservative — only long values)
  [/(?:Authorization:\s*Bearer\s+|[?&]access_token=|[?&]token=)[A-Za-z0-9_.\-]{20,}/gi, 'BEARER_TOKEN'],
];

function redact(input) {
  if (typeof input !== 'string' || !input) return input;
  let out = input;
  for (const [re, kind] of PATTERNS) {
    out = out.replace(re, `[REDACTED:${kind}]`);
  }
  return out;
}

// Simple self-test when run directly.
if (require.main === module) {
  const cases = [
    ['AKIA1234567890ABCDEF', 'AKIA'],
    ['sk_live_abc123def456ghi789jkl012mno345', 'STRIPE_LIVE'],
    ['ghp_abcdefghijklmnopqrstuvwxyzABCDEFGHIJ', 'GITHUB_PAT'],
    ['Authorization: Bearer abcdefghijklmnopqrstuvwxyz', 'BEARER'],
    ['no secret here just some path /foo/bar/baz.ts', 'no secret'],
  ];
  let pass = 0, fail = 0;
  for (const [input, expectedMarker] of cases) {
    const out = redact(input);
    const ok = expectedMarker === 'no secret' ? out === input : out.includes('[REDACTED:');
    if (ok) { pass++; console.log(`  PASS: ${input.slice(0, 50)}${input.length > 50 ? '…' : ''}`); }
    else { fail++; console.log(`  FAIL: ${input} → ${out}`); }
  }
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail > 0 ? 1 : 0);
}

module.exports = { redact };
