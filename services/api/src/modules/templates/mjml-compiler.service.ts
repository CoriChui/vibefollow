/**
 * MjmlCompilerService — compiles an MJML skeleton + slot values + design tokens
 * into a final { html, text } pair.
 *
 * Steps:
 *  1. Resolve skeleton source from SKELETON_SOURCES.
 *  2. Substitute {{slot}} and {{brand.X}} references via the inline Mustache renderer.
 *  3. Compile via the `mjml` package with validationLevel: 'strict'.
 *  4. Strip HTML to produce a plain-text fallback.
 *
 * FAIL-CLOSED invariant:
 *  compile() throws TemplateCompileError synchronously, before any DB tx.
 *  The method is purely CPU-bound — no await, no network, no DB.
 */

import { Injectable } from '@nestjs/common';
import mjml2html from 'mjml';
import { SKELETON_SOURCES, type SkeletonName } from './skeletons/skeleton-registry.js';
import type { DesignTokens } from './vibe-translations.js';
import { TemplateCompileError } from './template-compile-error.js';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

/** Key-value map of slot values provided by the caller / LLM slot-filler. */
export type SlotMap = {
  subject?: string;
  preheader?: string;
  greeting?: string;
  body_paragraphs?: string[];
  cta_text?: string;
  cta_url?: string;
  signature?: string;
  logo_url?: string;
  [key: string]: unknown;
};

export type CompileResult = {
  html: string;
  text: string;
};

// ---------------------------------------------------------------------------
// Tiny inline HTML utilities (no extra dep — mirrors email-renderer.service.ts)
// ---------------------------------------------------------------------------

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function stripHtmlToText(html: string): string {
  return html
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>/gi, '\n\n')
    .replace(/<\/tr>/gi, '\n')
    .replace(/<\/td>/gi, ' ')
    .replace(/<[^>]*>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

// ---------------------------------------------------------------------------
// Inline Mustache renderer
//
// Handles:
//   {{var}}              — scalar variable, HTML-escaped
//   {{brand.X}}          — nested brand token, HTML-escaped
//   {{#section}}...{{/section}}  — truthy / array section
//   {{^section}}...{{/section}}  — inverted section (falsy only)
//   {{.}}                — current item in an array loop, HTML-escaped
//
// Does NOT support lambdas, partials, or triple-mustache raw HTML
// (by design — we want injection-safe output at the slot level).
// ---------------------------------------------------------------------------

function renderMustache(template: string, data: Record<string, unknown>): string {
  /**
   * Resolve a dotted key path (e.g. "brand.primary") into the data object.
   */
  function resolve(key: string, ctx: Record<string, unknown>): unknown {
    if (key === '.') return undefined; // handled specially in section render
    const parts = key.split('.');
    let cur: unknown = ctx;
    for (const part of parts) {
      if (cur === null || cur === undefined || typeof cur !== 'object') return undefined;
      cur = (cur as Record<string, unknown>)[part];
    }
    return cur;
  }

  /**
   * Render sections {{#key}}...{{/key}} and inverted {{^key}}...{{/key}}.
   * Array sections iterate over each element, passing the element as context.
   */
  function renderSections(src: string, ctx: Record<string, unknown>): string {
    // Match {{#key}} or {{^key}} ... {{/key}} — non-greedy, handles nesting naively
    return src.replace(
      /\{\{([#^])([^}]+?)\}\}([\s\S]*?)\{\{\/\2\}\}/g,
      (_match, type: string, key: string, inner: string) => {
        const val = resolve(key.trim(), ctx);

        if (type === '^') {
          // Inverted section: render when value is falsy / empty array
          const isFalsy = !val || (Array.isArray(val) && val.length === 0);
          return isFalsy ? renderSections(inner, ctx) : '';
        }

        // Normal section (#)
        if (Array.isArray(val) && val.length > 0) {
          // Iterate: each element becomes the inner context
          return val
            .map((item) => {
              // Replace {{.}} with the escaped array element
              const itemStr = typeof item === 'string' ? item : String(item);
              const rendered = inner.replace(/\{\{\.\}\}/g, escapeHtml(itemStr));
              // Also expose the item as a plain object context for deeper templates
              let itemCtx: Record<string, unknown>;
              if (typeof item === 'object' && item !== null) {
                itemCtx = item as Record<string, unknown>;
              } else {
                itemCtx = {};
              }
              return renderSections(rendered, { ...ctx, ...itemCtx });
            })
            .join('');
        }

        if (val) {
          // Truthy scalar — render once
          return renderSections(inner, ctx);
        }

        return '';
      },
    );
  }

  /**
   * Replace all {{variable}} placeholders with escaped values.
   */
  function renderVariables(src: string, ctx: Record<string, unknown>): string {
    return src.replace(/\{\{([^#^/][^}]*?)\}\}/g, (_match, key: string) => {
      const val = resolve(key.trim(), ctx);
      if (typeof val === 'string') return escapeHtml(val);
      if (typeof val === 'number') return escapeHtml(String(val));
      if (typeof val === 'boolean') return escapeHtml(String(val));
      // Unsupported types (null, undefined, object, symbol, bigint, function) → blank.
      return '';
    });
  }

  // Process sections first (they may contain variables), then variables.
  const afterSections = renderSections(template, data);
  return renderVariables(afterSections, data);
}

// ---------------------------------------------------------------------------
// Service
// ---------------------------------------------------------------------------

@Injectable()
export class MjmlCompilerService {
  /**
   * Compile a named skeleton with the given slot values and design tokens.
   *
   * @throws TemplateCompileError('skeleton_not_found') when skeletonName is not registered.
   * @throws TemplateCompileError('mjml_validation_failed') when mjml strict validation fails.
   */
  compile(skeletonName: SkeletonName, slots: SlotMap, tokens: DesignTokens): CompileResult {
    // ── 1. Resolve skeleton ─────────────────────────────────────────────────
    const skeletonSource = SKELETON_SOURCES[skeletonName];
    if (!skeletonSource) {
      throw new TemplateCompileError('skeleton_not_found', { skeletonName });
    }

    // ── 2. Build Mustache data context ──────────────────────────────────────
    // brand.* tokens are nested under `brand` so {{brand.primary}} etc. work.
    const data: Record<string, unknown> = {
      ...slots,
      brand: {
        primary: tokens.primary,
        secondary: tokens.secondary,
        accent: tokens.accent,
        neutral: tokens.neutral,
        bg: tokens.bg,
        text: tokens.text,
        font_heading: tokens.font_heading,
        font_body: tokens.font_body,
        font_mono: tokens.font_mono,
      },
    };

    // ── 3. Render Mustache placeholders into the skeleton ───────────────────
    const renderedMjml = renderMustache(skeletonSource, data);

    // ── 4. Compile via mjml ─────────────────────────────────────────────────
    let result: ReturnType<typeof mjml2html>;
    try {
      result = mjml2html(renderedMjml, {
        validationLevel: 'strict',
        minify: false, // do not minify — snapshot tests need readable HTML
        keepComments: false,
        fonts: {}, // disable auto-import of Google Fonts
      });
    } catch (err) {
      throw new TemplateCompileError('mjml_validation_failed', {
        errors: [{ message: String(err) }],
      });
    }

    if (result.errors && result.errors.length > 0) {
      throw new TemplateCompileError('mjml_validation_failed', { errors: result.errors });
    }

    const html = result.html;

    // ── 5. Plain-text fallback ──────────────────────────────────────────────
    const text = stripHtmlToText(html);

    return { html, text };
  }
}
