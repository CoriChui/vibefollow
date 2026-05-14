/**
 * E2E tool-selection harness for the chat agent.
 *
 * For every prompt in chat-e2e-prompts.ts:
 *   1. POST /api/chat/sessions to mint a fresh session.
 *   2. POST /api/chat/sessions/:id/messages with the prompt.
 *   3. Parse the SSE stream and capture every `tool_use_start.name` and
 *      `confirmation_required.toolName`.
 *   4. Compare against the expected tool — pass if it fires anywhere in the
 *      stream, pass-as-first if it was the agent's first pick.
 *
 * Selection-only — write tools are tested up to the confirmation gate; no
 * DB mutations occur because the orchestrator stops on `confirmationRequired`.
 *
 * Usage:
 *   CHAT_E2E_JWT=$(cat /tmp/ai-followups-dev.jwt) \
 *   CHAT_E2E_PROJECT_ID=0f81b757-c121-452c-a4a6-3d2662675f49 \
 *   pnpm --filter @ai-revenue-manager/api exec tsx scripts/chat-e2e-tool-selection.ts
 */

import { PROMPTS, type PromptCase } from './chat-e2e-prompts.js';

const API_BASE = process.env.CHAT_E2E_API ?? 'http://localhost:54676';
const JWT = process.env.CHAT_E2E_JWT;
const PROJECT_ID = process.env.CHAT_E2E_PROJECT_ID;
const STREAM_TIMEOUT_MS = Number(process.env.CHAT_E2E_TIMEOUT_MS ?? '90000');
const ONLY = process.env.CHAT_E2E_ONLY; // optional regex to filter cases

if (!JWT || !PROJECT_ID) {
  console.error('Missing CHAT_E2E_JWT or CHAT_E2E_PROJECT_ID env vars.');
  process.exit(2);
}

interface CaseResult extends PromptCase {
  firstTool: string | null;
  allTools: string[];
  confirmed: string[];
  match: 'pass' | 'partial' | 'fail';
  durationMs: number;
  error?: string;
  sessionId?: string;
}

async function createSession(): Promise<string> {
  const res = await fetch(`${API_BASE}/api/chat/sessions`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${JWT!}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ projectId: PROJECT_ID }),
  });
  if (!res.ok) {
    throw new Error(`createSession ${res.status}: ${await res.text()}`);
  }
  const json = (await res.json()) as { data: { session: { id: string } } };
  return json.data.session.id;
}

async function runPrompt(
  sessionId: string,
  text: string,
  expected: string,
): Promise<{ firstTool: string | null; allTools: string[]; confirmed: string[] }> {
  const res = await fetch(`${API_BASE}/api/chat/sessions/${sessionId}/messages`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${JWT!}`,
      'Content-Type': 'application/json',
      Accept: 'text/event-stream',
    },
    body: JSON.stringify({ text, pageContext: { kind: 'none' } }),
  });

  if (!res.ok || !res.body) {
    throw new Error(`stream ${res.status}: ${await res.text()}`);
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  const allTools: string[] = [];
  const confirmed: string[] = [];
  let firstTool: string | null = null;
  let done = false;
  const start = Date.now();

  try {
    while (!done) {
      if (Date.now() - start > STREAM_TIMEOUT_MS) {
        throw new Error(`stream timeout after ${STREAM_TIMEOUT_MS}ms`);
      }
      const { value, done: streamDone } = await reader.read();
      if (streamDone) break;
      buffer += decoder.decode(value, { stream: true });
      // Normalise CRLF -> LF (SSE allows both)
      buffer = buffer.replace(/\r\n/g, '\n');
      let idx;
      while ((idx = buffer.indexOf('\n\n')) >= 0) {
        const frame = buffer.slice(0, idx);
        buffer = buffer.slice(idx + 2);
        const dataLine = frame.split('\n').find((l) => l.startsWith('data:'));
        if (!dataLine) continue;
        const json = dataLine.slice(5).trim();
        if (!json) continue;
        let evt: { type: string; name?: string; toolName?: string };
        try {
          evt = JSON.parse(json);
        } catch {
          continue;
        }
        if (evt.type === 'tool_use_start' && typeof evt.name === 'string') {
          allTools.push(evt.name);
          if (firstTool === null) firstTool = evt.name;
          // Early exit once expected has fired — saves time + Anthropic spend
          if (evt.name === expected) {
            done = true;
            break;
          }
        } else if (evt.type === 'confirmation_required' && typeof evt.toolName === 'string') {
          confirmed.push(evt.toolName);
          if (firstTool === null) firstTool = evt.toolName;
          if (evt.toolName === expected) {
            done = true;
            break;
          }
        } else if (evt.type === 'done' || evt.type === 'error') {
          done = true;
          break;
        }
      }
    }
  } finally {
    try {
      await reader.cancel();
    } catch {
      // ignore
    }
  }

  return { firstTool, allTools, confirmed };
}

function classify(
  expected: string,
  r: { firstTool: string | null; allTools: string[]; confirmed: string[] },
): 'pass' | 'partial' | 'fail' {
  if (r.firstTool === expected) return 'pass';
  if (r.allTools.includes(expected) || r.confirmed.includes(expected)) return 'partial';
  return 'fail';
}

function summariseTools(r: { allTools: string[]; confirmed: string[] }): string {
  const u = Array.from(new Set([...r.allTools, ...r.confirmed]));
  return u.length === 0 ? '(none)' : u.join(',');
}

async function main(): Promise<void> {
  let cases = PROMPTS;
  if (ONLY) {
    const rx = new RegExp(ONLY);
    cases = cases.filter((c) => rx.test(c.tool) || rx.test(c.prompt));
    console.log(`# filter "${ONLY}" → ${cases.length} cases`);
  }
  const results: CaseResult[] = [];
  const t0 = Date.now();

  for (const c of cases) {
    const caseStart = Date.now();
    let sessionId = '';
    try {
      sessionId = await createSession();
      const r = await runPrompt(sessionId, c.prompt, c.tool);
      const match = classify(c.tool, r);
      results.push({
        ...c,
        ...r,
        match,
        durationMs: Date.now() - caseStart,
        sessionId,
      });
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      results.push({
        ...c,
        firstTool: null,
        allTools: [],
        confirmed: [],
        match: 'fail',
        durationMs: Date.now() - caseStart,
        error: msg,
        sessionId: sessionId || undefined,
      });
    }
    const last = results[results.length - 1]!;
    const marker = last.match === 'pass' ? '+' : last.match === 'partial' ? '~' : '-';
    const promptShort = last.prompt.length > 64 ? last.prompt.slice(0, 64) + '…' : last.prompt;
    const errSuffix = last.error ? ` ERR: ${last.error}` : '';
    console.log(
      `[${results.length}/${cases.length}] ${marker} ${last.tool}  first=${last.firstTool ?? 'NONE'}  picked=${summariseTools(last)}  ${last.durationMs}ms  "${promptShort}"${errSuffix}`,
    );
  }

  // ── final tallies ──
  const totalMs = Date.now() - t0;
  const pass = results.filter((r) => r.match === 'pass').length;
  const partial = results.filter((r) => r.match === 'partial').length;
  const fail = results.filter((r) => r.match === 'fail').length;

  console.log('\n══════════════════════════════════════════════════════════');
  console.log(`Total: ${results.length} cases in ${(totalMs / 1000).toFixed(1)}s`);
  console.log(`  + pass    (expected = first tool):  ${pass}`);
  console.log(`  ~ partial (expected called later):  ${partial}`);
  console.log(`  - fail    (expected never called):  ${fail}`);
  console.log('══════════════════════════════════════════════════════════\n');

  const byTool: Record<
    string,
    { pass: number; partial: number; fail: number; kind: 'read' | 'write' }
  > = {};
  for (const r of results) {
    byTool[r.tool] ??= { pass: 0, partial: 0, fail: 0, kind: r.kind };
    byTool[r.tool][r.match]++;
  }
  console.log('Per-tool (pass / partial / fail):');
  const sorted = Object.entries(byTool).sort(([a], [b]) => a.localeCompare(b));
  for (const [tool, c] of sorted) {
    const flag = c.pass === 0 && c.partial === 0 ? '✗' : c.fail > 0 ? '~' : c.pass > 0 ? '✓' : '?';
    console.log(`  ${flag} [${c.kind}] ${tool.padEnd(36)} ${c.pass}/${c.partial}/${c.fail}`);
  }

  // Detailed mismatch report
  const mismatches = results.filter((r) => r.match !== 'pass');
  if (mismatches.length > 0) {
    console.log('\n── Mismatch detail ──');
    for (const r of mismatches) {
      console.log(`  [${r.match}] ${r.tool}`);
      console.log(`     prompt: "${r.prompt}"`);
      console.log(`     first:  ${r.firstTool ?? 'NONE'}`);
      console.log(`     all:    ${summariseTools(r)}`);
      if (r.error) console.log(`     error:  ${r.error}`);
    }
  }

  process.exitCode = fail > 0 ? 1 : 0;
}

main().catch((e) => {
  console.error('harness crashed:', e);
  process.exitCode = 1;
});
