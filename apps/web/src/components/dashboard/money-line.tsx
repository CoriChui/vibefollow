import type { ReactNode } from 'react';

export interface MoneyLineProps {
  sent: number;
  conversions: number;
  conversionRate: number | null;
  pendingDrafts: number;
}

export function MoneyLine({ sent, conversions, conversionRate, pendingDrafts }: MoneyLineProps) {
  let body: ReactNode;
  if (sent > 0) {
    const rate =
      conversionRate != null ? ` · ${(conversionRate * 100).toFixed(1)}% conversion` : '';
    body = (
      <>
        This week — <strong>{sent} sent</strong> · <strong>{conversions} conversions</strong>
        {rate}
      </>
    );
  } else if (pendingDrafts > 0) {
    body = (
      <>
        <strong>{pendingDrafts} emails ready</strong> — approve to start sending.
      </>
    );
  } else {
    body = (
      <>
        Your AI is set up. <strong>Connect your app</strong> to start sending.
      </>
    );
  }
  return <p className="font-serif text-xl text-charcoal">{body}</p>;
}
