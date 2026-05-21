/**
 * MicIcon — minimal stroke microphone glyph. Replaces the colourful
 * 🎙 emoji that was being used everywhere; the emoji rendered
 * differently across operating systems and felt ornamental against
 * the otherwise mid-century-mono brand.
 *
 * Usage:
 *   <MicIcon className="w-4 h-4 text-cream" />
 *
 * The icon inherits `currentColor` so the caller controls the colour
 * via Tailwind text-* classes.
 */

interface Props {
  className?: string;
}

export function MicIcon({ className }: Props) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className}
    >
      <rect x="9" y="3" width="6" height="11" rx="3" />
      <path d="M5 11a7 7 0 0 0 14 0" />
      <path d="M12 18v3" />
    </svg>
  );
}
