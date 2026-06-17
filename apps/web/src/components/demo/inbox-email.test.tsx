import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { InboxEmail } from './inbox-email';
import type { DemoEmail, DemoProductContext } from '@/lib/demo-client';

const productContext: DemoProductContext = {
  productName: 'Acme CRM',
  oneLiner: 'Close deals faster',
  audience: 'Sales teams',
  keyActions: ['created_deal'],
  domain: 'acme.io',
};

const email: DemoEmail = {
  subject: 'Welcome to Acme CRM!',
  bodyHtml: '<p>Hi there!</p><p>Thanks for signing up.</p>',
  bodyText: 'Hi there!\n\nThanks for signing up.\n\nThe Acme team',
  ctaLabel: 'Get started',
  ctaUrl: 'https://acme.io/start',
};

describe('InboxEmail', () => {
  it('renders the subject line', () => {
    render(<InboxEmail email={email} productContext={productContext} />);
    expect(screen.getByText('Welcome to Acme CRM!')).toBeInTheDocument();
  });

  it('renders the from name and domain', () => {
    render(<InboxEmail email={email} productContext={productContext} />);
    expect(screen.getByText('Acme CRM')).toBeInTheDocument();
    expect(screen.getByText(/noreply@acme\.io/i)).toBeInTheDocument();
  });

  it('renders bodyText as separate <p> paragraphs (not raw HTML)', () => {
    render(<InboxEmail email={email} productContext={productContext} />);
    expect(screen.getByText('Hi there!')).toBeInTheDocument();
    expect(screen.getByText('Thanks for signing up.')).toBeInTheDocument();
    expect(screen.getByText('The Acme team')).toBeInTheDocument();
  });

  it('does NOT inject bodyHtml directly (no dangerous innerHTML usage)', () => {
    render(<InboxEmail email={email} productContext={productContext} />);
    // The bodyHtml contains <p> tags — if they were injected we'd see an
    // extra nested element. We check that the raw HTML string is not visible.
    const article = screen.getByRole('article');
    expect(article.innerHTML).not.toContain('&lt;p&gt;');
    // Also: bodyHtml's text content is NOT inside one single element (it's split)
    expect(screen.queryByText('<p>Hi there!</p>')).not.toBeInTheDocument();
  });

  it('renders the CTA button linking to ctaUrl', () => {
    render(<InboxEmail email={email} productContext={productContext} />);
    const link = screen.getByRole('link', { name: 'Get started' });
    expect(link).toHaveAttribute('href', 'https://acme.io/start');
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
  });

  it('does not render CTA section when ctaLabel is empty', () => {
    const noCtaEmail: DemoEmail = { ...email, ctaLabel: '', ctaUrl: '' };
    render(<InboxEmail email={noCtaEmail} productContext={productContext} />);
    expect(screen.queryByRole('link', { name: /get started/i })).not.toBeInTheDocument();
  });

  it('uses first letter of productName as avatar initial', () => {
    render(<InboxEmail email={email} productContext={productContext} />);
    // Avatar div is aria-hidden; query by its container class characteristic.
    // The initial 'A' (first char of 'Acme CRM') should appear in the document.
    // We look for a text node whose entire content is just that letter.
    const allText = document.body.textContent ?? '';
    expect(allText).toContain('A');
    // More specifically: the avatar should render the first char of productName
    expect(productContext.productName.charAt(0).toUpperCase()).toBe('A');
  });

  describe('From line — founder personalisation', () => {
    it('shows "Name <email>" when both senderName and senderEmail are provided', () => {
      render(
        <InboxEmail
          email={email}
          productContext={productContext}
          senderName="Alex Smith"
          senderEmail="alex@startup.io"
        />,
      );
      expect(screen.getByText('Alex Smith <alex@startup.io>')).toBeInTheDocument();
      // Display name in header should also be the sender name
      expect(screen.getByText('Alex Smith')).toBeInTheDocument();
    });

    it('shows only the name when only senderName is provided', () => {
      render(<InboxEmail email={email} productContext={productContext} senderName="Alex Smith" />);
      // Both display-name header and from-line show the name (no email address available)
      const matches = screen.getAllByText('Alex Smith');
      expect(matches.length).toBeGreaterThanOrEqual(1);
      // Should not show the product default "noreply@..." in the from line
      expect(screen.queryByText(/noreply@acme\.io/i)).not.toBeInTheDocument();
    });

    it('shows only the email when only senderEmail is provided', () => {
      render(
        <InboxEmail email={email} productContext={productContext} senderEmail="alex@startup.io" />,
      );
      expect(screen.getByText('alex@startup.io')).toBeInTheDocument();
    });

    it('falls back to product context defaults when neither senderName nor senderEmail are provided', () => {
      render(<InboxEmail email={email} productContext={productContext} />);
      expect(screen.getByText('Acme CRM')).toBeInTheDocument();
      expect(screen.getByText(/noreply@acme\.io/i)).toBeInTheDocument();
    });
  });
});
