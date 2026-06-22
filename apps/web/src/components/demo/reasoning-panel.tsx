interface ReasoningPanelProps {
  reasoning: string;
}

/**
 * Displays the agent's rationale for the generated demo email — a short,
 * founder-facing explanation of the recipient's likely behavioral journey and
 * why this message + CTA fit them.
 *
 * On the public demo this context is illustrative (the recipient is fictional),
 * so the copy stays confident but is framed as the agent's reasoning, not a
 * measured fact about a real user.
 */
export function ReasoningPanel({ reasoning }: ReasoningPanelProps) {
  return (
    <aside
      aria-label="Why the agent sent this"
      className="rounded-card border-[1.5px] border-charcoal bg-cream p-5 space-y-2"
    >
      <p className="text-[10px] font-mono uppercase tracking-[0.14em] text-charcoal-soft">
        🧠 Why the agent sent this
      </p>
      <p className="text-sm text-charcoal leading-relaxed">{reasoning}</p>
    </aside>
  );
}
