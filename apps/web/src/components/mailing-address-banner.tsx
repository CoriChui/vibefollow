// Persistent global banner that warns the founder when no mailing address
// has been set. CAN-SPAM § 7704 requires a physical postal address on every
// commercial email; omitting it blocks autopilot sends at the deadline gate.
//
// Renders null when mailingAddress is non-empty — keeps the DOM clean for
// the majority of sessions where the founder has already filled in the field.

import { Link } from 'react-router';
import { useSettings } from '@/lib/hooks/settings';

interface MailingAddressBannerProps {
  projectId: string;
}

export function MailingAddressBanner({ projectId }: MailingAddressBannerProps) {
  const { data: settings } = useSettings(projectId);

  // Still loading or already set — render nothing.
  if (!settings || settings.mailingAddress?.trim()) {
    return null;
  }

  return (
    <div
      role="status"
      data-testid="mailing-address-global-banner"
      className="rounded border-l-4 border-mustard bg-mustard/10 px-4 py-3 text-[13px] text-charcoal mx-4 mt-4"
    >
      ⚠️ You&apos;re sending emails without a mailing address — it&apos;s required by CAN-SPAM and
      hurts deliverability.{' '}
      <Link to="/projects/settings" className="underline font-medium hover:text-mustard">
        Add it in Settings →
      </Link>
    </div>
  );
}
