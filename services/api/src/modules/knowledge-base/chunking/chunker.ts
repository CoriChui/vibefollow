/**
 * Text chunker for knowledge-base ingestion.
 *
 * Uses `tiktoken` (cl100k_base — the BPE used by both ada-002 and the
 * text-embedding-3-* family) for exact token counting. Splits on paragraph
 * boundaries, hard-splits oversized paragraphs by token count, and emits
 * chunks with an optional token overlap so single-boundary topics retain
 * context.
 *
 * REQ-022: Chunks respect min/max bounds. Last chunk may be shorter than min.
 */

import { get_encoding } from 'tiktoken';

const enc = get_encoding('cl100k_base');

/** Exact token count for a string under the cl100k_base BPE. */
export function countTokens(text: string): number {
  return enc.encode(text).length;
}

function encodeTokens(text: string): Uint32Array {
  return enc.encode(text);
}

function decodeTokens(tokens: Uint32Array): string {
  return new TextDecoder().decode(enc.decode(tokens));
}

/** Hard-split a paragraph into pieces that each fit within maxTokens. */
function hardSplit(paragraph: string, maxTokens: number): string[] {
  const tokens = encodeTokens(paragraph);
  if (tokens.length <= maxTokens) return [paragraph];

  const pieces: string[] = [];
  for (let i = 0; i < tokens.length; i += maxTokens) {
    pieces.push(decodeTokens(tokens.slice(i, i + maxTokens)));
  }
  return pieces;
}

/** Return the last `overlapTokens` tokens of `text` as a continuity bridge. */
function tailTokens(text: string, overlapTokens: number): string {
  if (overlapTokens <= 0 || !text) return '';
  const tokens = encodeTokens(text);
  if (tokens.length <= overlapTokens) return text;
  return decodeTokens(tokens.slice(tokens.length - overlapTokens));
}

export interface ChunkOpts {
  min: number;
  max: number;
  /** Token count to repeat from end of previous chunk at start of next. 0 disables. */
  overlap?: number;
}

export function chunkText(input: string, opts: ChunkOpts): string[] {
  const { min, max, overlap = 0 } = opts;
  if (!input.trim()) return [];

  const rawParagraphs = input
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean);

  // Token-exact hard-split for oversized paragraphs.
  const paragraphs: string[] = [];
  for (const p of rawParagraphs) {
    if (countTokens(p) > max) {
      paragraphs.push(...hardSplit(p, max));
    } else {
      paragraphs.push(p);
    }
  }

  const chunks: string[] = [];
  let current: string[] = [];
  let currentTokens = 0;

  const emit = (): void => {
    if (current.length === 0) return;
    const text = current.join('\n\n');
    chunks.push(text);
    // Seed the next chunk with an overlap bridge from what we just emitted.
    const bridge = tailTokens(text, overlap);
    current = bridge ? [bridge] : [];
    currentTokens = bridge ? countTokens(bridge) : 0;
  };

  for (const para of paragraphs) {
    const paraTokens = countTokens(para);

    // Flush if appending this paragraph would exceed max.
    if (currentTokens + paraTokens > max && current.length > (overlap > 0 ? 1 : 0)) {
      emit();
    }

    current.push(para);
    currentTokens += paraTokens;

    // Flush once we've crossed min.
    if (currentTokens >= min) {
      emit();
    }
  }

  // Emit remainder. If no chunks have been emitted yet, the remainder IS the
  // full input — always keep it. If chunks already exist, only emit when the
  // remainder carries new content beyond the seeded overlap bridge (pure-
  // overlap tails would duplicate retrieval hits).
  if (current.length > 0) {
    if (chunks.length === 0 || currentTokens > overlap) {
      chunks.push(current.join('\n\n'));
    }
  }

  return chunks.filter(Boolean);
}
