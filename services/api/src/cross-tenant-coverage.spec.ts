/**
 * Cross-tenant guard coverage (static analysis).
 *
 * Catches the leak class where a `:projectId`-scoped controller method does
 * not pull `founder.id` from `@CurrentFounder()` and pass it to its service
 * — meaning the service has no founderId to scope its Prisma query by, and
 * any authenticated founder can read another founder's project's data by
 * passing the target projectId.
 *
 * Enforced rules:
 *   R1. Any handler in a controller whose effective route contains `:projectId`
 *       MUST accept a `@CurrentFounder()` parameter.
 *   R2. The handler body MUST reference `founder` (the parameter) somewhere
 *       in its implementation — i.e. pass it down to a service. Mere presence
 *       of the parameter without use is a false-positive shield, not a fix.
 *
 * Allowlist:
 *   Controllers authenticated via a non-JWT mechanism (signed webhook payload,
 *   MCP API key, one-click unsubscribe token) are exempt. They MUST still
 *   enforce tenant isolation via their own auth path; that check lives
 *   elsewhere (the guard they use validates the scope on every request).
 */

import fs from 'node:fs';
import path from 'node:path';

const MODULES_ROOT = path.resolve(__dirname, 'modules');

/**
 * Per-method auto-exemption: any handler decorated with `@Public()` is outside
 * the founder-JWT flow by design (signed inbound webhook, MCP-key authenticated
 * loopback, RFC 8058 unsubscribe, email-recipient avatar fetch, ingest API-key
 * authenticated /v1 routes). Tenant isolation in those paths is enforced by the
 * route's own auth mechanism, not by `@CurrentFounder()`.
 *
 * No file-level allowlist needed — `@Public()` IS the canonical signal in this
 * codebase. If a new endpoint genuinely cannot use `@CurrentFounder()` and is
 * not `@Public()`, adding it here means we need to widen the check, not
 * paper over it.
 */

function listControllerFiles(): string[] {
  const out: string[] = [];
  function walk(dir: string) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name === 'node_modules' || entry.name === 'dist') continue;
        walk(full);
        continue;
      }
      if (entry.name.endsWith('.controller.ts') && !entry.name.endsWith('.spec.ts')) {
        out.push(full);
      }
    }
  }
  walk(MODULES_ROOT);
  return out;
}

function extractRoutePath(decoratorArgs: string): string {
  const match = decoratorArgs.match(/['"`]([^'"`]*)['"`]/);
  return match?.[1] ?? '';
}

interface Handler {
  className: string;
  classRoute: string;
  method: string;
  methodRoute: string;
  signature: string;
  body: string;
  lineNumber: number;
  /** Concatenated decorators between the HTTP-verb decorator and the method name. */
  chainedDecorators: string;
}

/**
 * Bracket-balanced scan. Walks past any chained `@Decorator(...)` blocks and
 * returns the index right after the last one. If `start` is not at `@`, no-op.
 */
function skipDecoratorsAndWhitespace(source: string, start: number): number {
  let i = start;
  while (i < source.length) {
    // Skip whitespace + comments
    while (i < source.length) {
      const c = source[i];
      if (c === ' ' || c === '\t' || c === '\n' || c === '\r') {
        i++;
        continue;
      }
      // Line comment
      if (c === '/' && source[i + 1] === '/') {
        const nl = source.indexOf('\n', i);
        if (nl === -1) return source.length;
        i = nl + 1;
        continue;
      }
      // Block comment
      if (c === '/' && source[i + 1] === '*') {
        const close = source.indexOf('*/', i + 2);
        if (close === -1) return source.length;
        i = close + 2;
        continue;
      }
      break;
    }

    if (source[i] !== '@') break;

    // Decorator: `@Name` or `@Name(...)`. Skip past the optional paren block.
    i++;
    // identifier
    while (i < source.length && /[A-Za-z0-9_]/.test(source[i] ?? '')) i++;
    // optional .property chain (e.g. `@Foo.bar(...)`)
    while (source[i] === '.') {
      i++;
      while (i < source.length && /[A-Za-z0-9_]/.test(source[i] ?? '')) i++;
    }
    // optional generic <...>
    if (source[i] === '<') {
      const close = findMatchingAngle(source, i);
      if (close === -1) return source.length;
      i = close + 1;
    }
    // optional paren block
    if (source[i] === '(') {
      const close = findMatchingParen(source, i);
      if (close === -1) return source.length;
      i = close + 1;
    }
  }
  return i;
}

function findMatchingParen(source: string, openIdx: number): number {
  let depth = 0;
  let inString: string | null = null;
  for (let i = openIdx; i < source.length; i++) {
    const c = source[i];
    if (inString) {
      if (c === '\\') {
        i++;
        continue;
      }
      if (c === inString) inString = null;
      continue;
    }
    if (c === '"' || c === "'" || c === '`') {
      inString = c;
      continue;
    }
    if (c === '(') depth++;
    else if (c === ')') {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function findMatchingAngle(source: string, openIdx: number): number {
  let depth = 0;
  for (let i = openIdx; i < source.length; i++) {
    const c = source[i];
    if (c === '<') depth++;
    else if (c === '>' && source[i - 1] !== '=') {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

/**
 * From the method's signature close paren, return the index of the body's
 * opening `{` — skipping type-annotation brackets in any return type.
 *
 * Walks all bracket families together so we only stop on a `{` when we're at
 * outermost depth across `<>`, `[]`, `()` (the body brace itself is `{` at
 * depth 0).
 */
function findBodyStart(source: string, methodCloseParenIdx: number): number {
  let angle = 0;
  let bracket = 0;
  let paren = 0;
  let inString: string | null = null;

  for (let i = methodCloseParenIdx + 1; i < source.length; i++) {
    const c = source[i];
    if (inString) {
      if (c === '\\') {
        i++;
        continue;
      }
      if (c === inString) inString = null;
      continue;
    }
    if (c === '"' || c === "'" || c === '`') {
      inString = c;
      continue;
    }
    if (c === '<') angle++;
    else if (c === '>') {
      if (source[i - 1] !== '=') angle--;
    } else if (c === '[') bracket++;
    else if (c === ']') bracket--;
    else if (c === '(') paren++;
    else if (c === ')') paren--;
    else if (c === '{') {
      if (angle + bracket + paren <= 0) return i;
    }
  }
  return -1;
}

function findMatchingBrace(source: string, openIdx: number): number {
  let depth = 0;
  let inString: string | null = null;
  for (let i = openIdx; i < source.length; i++) {
    const c = source[i];
    if (inString) {
      if (c === '\\') {
        i++;
        continue;
      }
      if (c === inString) inString = null;
      continue;
    }
    if (c === '"' || c === "'" || c === '`') {
      inString = c;
      continue;
    }
    if (c === '{') depth++;
    else if (c === '}') {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function parseControllerFile(source: string): Handler[] {
  const handlers: Handler[] = [];

  // Find every @Controller(...) class decorator.
  const classRe = /@Controller\(([^)]*)\)\s*(?:export\s+)?class\s+(\w+)/g;
  const classes: Array<{
    className: string;
    classRoute: string;
    classBodyStart: number;
    classBodyEnd: number;
  }> = [];

  for (let match: RegExpExecArray | null; (match = classRe.exec(source)) !== null; ) {
    const classRoute = extractRoutePath(match[1] ?? '');
    const className = match[2] ?? '';
    const openBraceIdx = source.indexOf('{', match.index + match[0].length);
    if (openBraceIdx === -1) continue;
    const closeBraceIdx = findMatchingBrace(source, openBraceIdx);
    if (closeBraceIdx === -1) continue;
    classes.push({
      className,
      classRoute,
      classBodyStart: openBraceIdx + 1,
      classBodyEnd: closeBraceIdx,
    });
  }

  // For each class, find HTTP-method decorators inside its body and the
  // method that follows (skipping any chained decorators).
  const HTTP_VERBS = ['Get', 'Post', 'Put', 'Patch', 'Delete', 'All', 'Head', 'Options'];
  const verbRe = new RegExp(`@(${HTTP_VERBS.join('|')})\\(`, 'g');

  for (const cls of classes) {
    const classBody = source.slice(cls.classBodyStart, cls.classBodyEnd);

    verbRe.lastIndex = 0;
    for (let match: RegExpExecArray | null; (match = verbRe.exec(classBody)) !== null; ) {
      const decoratorParenStart = match.index + match[0].length - 1;
      const decoratorParenEnd = findMatchingParen(classBody, decoratorParenStart);
      if (decoratorParenEnd === -1) continue;
      const methodRoute = extractRoutePath(
        classBody.slice(decoratorParenStart + 1, decoratorParenEnd),
      );

      // Walk past all subsequent decorators to the actual method name.
      const methodNameStart = skipDecoratorsAndWhitespace(classBody, decoratorParenEnd + 1);
      const chainedDecorators = classBody.slice(decoratorParenEnd + 1, methodNameStart);
      const methodNameMatch = classBody.slice(methodNameStart).match(/^(?:async\s+)?(\w+)\s*\(/);
      if (!methodNameMatch) continue;
      const methodName = methodNameMatch[1] ?? '';

      const sigOpenParen =
        methodNameStart + (methodNameMatch.index ?? 0) + methodNameMatch[0].length - 1;
      const sigCloseParen = findMatchingParen(classBody, sigOpenParen);
      if (sigCloseParen === -1) continue;
      const signature = classBody.slice(sigOpenParen, sigCloseParen + 1);

      const bodyOpenBrace = findBodyStart(classBody, sigCloseParen);
      if (bodyOpenBrace === -1) continue;
      const bodyCloseBrace = findMatchingBrace(classBody, bodyOpenBrace);
      if (bodyCloseBrace === -1) continue;
      const body = classBody.slice(bodyOpenBrace, bodyCloseBrace + 1);

      const absoluteOffset = cls.classBodyStart + match.index;
      const lineNumber = source.slice(0, absoluteOffset).split('\n').length;

      handlers.push({
        className: cls.className,
        classRoute: cls.classRoute,
        method: methodName,
        methodRoute,
        signature,
        body,
        lineNumber,
        chainedDecorators,
      });
    }
  }

  return handlers;
}

interface Violation {
  file: string;
  handler: string;
  route: string;
  line: number;
  reason: string;
}

function effectiveRoute(handler: Handler): string {
  if (!handler.classRoute) return handler.methodRoute;
  if (!handler.methodRoute) return handler.classRoute;
  return `${handler.classRoute}/${handler.methodRoute}`.replace(/\/+/g, '/');
}

function isProjectIdScoped(route: string): boolean {
  return /:projectId\b/.test(route);
}

function rejectIfMissingFounder(handler: Handler): string | null {
  if (!/@CurrentFounder\(\)/.test(handler.signature)) {
    return 'handler signature lacks @CurrentFounder() — founder.id is not in scope';
  }
  if (!/\bfounder\b/.test(handler.body)) {
    return 'handler accepts @CurrentFounder() but body never references it — founder.id is not passed to the service';
  }
  return null;
}

describe('Cross-tenant guard coverage (static analysis)', () => {
  it('parser walks a sensible number of :projectId-scoped handlers (regression guard against silent passes)', () => {
    let scoped = 0;
    for (const file of listControllerFiles()) {
      const handlers = parseControllerFile(fs.readFileSync(file, 'utf8'));
      for (const h of handlers) {
        if (isProjectIdScoped(effectiveRoute(h))) scoped++;
      }
    }
    // The codebase has ~80 :projectId-scoped endpoints across ~20 controllers.
    // If this drops to 0 the parser is broken and the main check passes trivially.
    expect(scoped).toBeGreaterThanOrEqual(30);
  });

  it('every `:projectId`-scoped handler accepts and uses @CurrentFounder()', () => {
    const violations: Violation[] = [];

    for (const file of listControllerFiles()) {
      const relPath = path.relative(MODULES_ROOT, file);
      const source = fs.readFileSync(file, 'utf8');
      const handlers = parseControllerFile(source);

      for (const handler of handlers) {
        const route = effectiveRoute(handler);
        if (!isProjectIdScoped(route)) continue;
        // `@Public()` on the handler signals it's outside the founder-JWT
        // flow and its tenant isolation is enforced by the route's own auth
        // mechanism. See the file-level note.
        if (/@Public\(\)/.test(handler.chainedDecorators)) continue;
        const reason = rejectIfMissingFounder(handler);
        if (reason) {
          violations.push({
            file: relPath,
            handler: `${handler.className}#${handler.method}`,
            route,
            line: handler.lineNumber,
            reason,
          });
        }
      }
    }

    if (violations.length > 0) {
      const formatted = violations
        .map(
          (v) =>
            `  - ${v.file}:${v.line} ${v.handler}\n` +
            `    route: ${v.route}\n` +
            `    reason: ${v.reason}`,
        )
        .join('\n');
      throw new Error(
        `Tenant-isolation static check failed (${violations.length} violation(s)):\n${formatted}\n\n` +
          'Each :projectId-scoped controller method must accept @CurrentFounder() and pass founder.id to its service. ' +
          'If the route is intentionally outside the founder-JWT flow (signed webhook, MCP key, unsubscribe token, email-recipient avatar), decorate the handler with @Public() and the check will skip it.',
      );
    }
  });
});
