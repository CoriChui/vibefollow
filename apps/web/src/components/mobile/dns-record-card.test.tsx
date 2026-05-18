import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { DnsRecordCard } from './dns-record-card';

describe('DnsRecordCard', () => {
  beforeEach(() => {
    Object.assign(navigator, {
      clipboard: { writeText: vi.fn().mockResolvedValue(undefined) },
    });
  });

  it('renders the record type, hostname prefix, faded parent suffix, and value', () => {
    render(
      <DnsRecordCard
        type="TXT"
        name="pm._domainkey.acme.io"
        parentDomain="acme.io"
        value="k=rsa; p=AAAA..."
        status="pending"
      />,
    );

    expect(screen.getByText('TXT')).toBeInTheDocument();
    // Prefix surfaces directly so the founder copies only the relative part.
    expect(screen.getByText('pm._domainkey')).toBeInTheDocument();
    // Suffix renders in a faded sibling span so it's visually subordinate
    // but still informative; we assert by exact text since
    // `getByText('.acme.io')` would otherwise match the parent label too.
    expect(screen.getByText('.acme.io')).toBeInTheDocument();
    expect(screen.getByText('k=rsa; p=AAAA...')).toBeInTheDocument();
  });

  it('renders the Verified status pill when status is "verified"', () => {
    render(
      <DnsRecordCard
        type="CNAME"
        name="pm-bounces.acme.io"
        parentDomain="acme.io"
        value="pm.mtasv.net"
        status="verified"
      />,
    );

    expect(screen.getByText('Verified')).toBeInTheDocument();
  });

  it('renders 44px touch-target copy buttons that are always visible (no hover-only)', () => {
    render(
      <DnsRecordCard
        type="TXT"
        name="pm._domainkey.acme.io"
        parentDomain="acme.io"
        value="k=rsa; p=AAAA..."
        status="pending"
      />,
    );

    const hostBtn = screen.getByRole('button', { name: 'Copy hostname' });
    const valueBtn = screen.getByRole('button', { name: 'Copy value' });
    // size="touch" → h-11 → 44px minimum WCAG touch target.
    expect(hostBtn.className).toMatch(/h-11/);
    expect(valueBtn.className).toMatch(/h-11/);
  });

  it('copies the prefix (not the FQDN) when Copy hostname is clicked', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.assign(navigator, { clipboard: { writeText } });

    render(
      <DnsRecordCard
        type="TXT"
        name="pm._domainkey.acme.io"
        parentDomain="acme.io"
        value="k=rsa; p=AAAA..."
        status="pending"
      />,
    );

    await userEvent.click(screen.getByRole('button', { name: 'Copy hostname' }));
    // Most DNS provider UIs auto-append the parent domain; we copy only
    // the relative prefix to avoid the doubled-suffix gotcha.
    expect(writeText).toHaveBeenCalledWith('pm._domainkey');
  });

  it('copies the full value when Copy value is clicked', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.assign(navigator, { clipboard: { writeText } });

    render(
      <DnsRecordCard
        type="TXT"
        name="pm._domainkey.acme.io"
        parentDomain="acme.io"
        value="k=rsa; p=AAAA..."
        status="pending"
      />,
    );

    await userEvent.click(screen.getByRole('button', { name: 'Copy value' }));
    expect(writeText).toHaveBeenCalledWith('k=rsa; p=AAAA...');
  });

  it('falls back to the full name when parentDomain is omitted', () => {
    render(
      <DnsRecordCard type="TXT" name="_dmarc" value="v=DMARC1; p=quarantine;" status="pending" />,
    );

    // No suffix-split when parentDomain is absent — useful for the optional
    // DMARC record where the host is just `_dmarc`.
    expect(screen.getByText('_dmarc')).toBeInTheDocument();
  });
});
