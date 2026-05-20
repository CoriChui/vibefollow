/**
 * Compose a base system instruction with the founder's optional free-text
 * voice & tone instructions.
 *
 * The function is pure: identical input produces a byte-identical string so
 * the Anthropic prompt-cache contract on `buildPromptCachePrefix` is preserved
 * across calls within the same (project, voiceInstructions) combination.
 *
 * Shape when instructions are present:
 *
 *   {baseInstruction}
 *
 *   ## Voice & tone instructions from the founder
 *
 *   {voiceInstructions}
 *
 * When null, empty, or whitespace-only, the base instruction is returned
 * unchanged so projects without instructions stay byte-stable.
 */
export function composeSystemInstructionWithVoice(
  baseInstruction: string,
  voiceInstructions: string | null | undefined,
  voiceFineTuneBlock?: string | null,
): string {
  let out = baseInstruction;
  if (voiceInstructions !== null && voiceInstructions !== undefined) {
    const trimmed = voiceInstructions.trim();
    if (trimmed.length > 0) {
      out = `${out}\n\n## Voice & tone instructions from the founder\n\n${trimmed}`;
    }
  }
  if (voiceFineTuneBlock && voiceFineTuneBlock.trim().length > 0) {
    out = `${out}\n\n${voiceFineTuneBlock}`;
  }
  return out;
}
