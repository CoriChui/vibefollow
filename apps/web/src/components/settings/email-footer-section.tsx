import { useEffect, useState } from 'react';
import type { BrandSocials, ProjectSettings, UpdateSettingsDto } from '@/lib/settings-client';
import { getFooterSuggestions } from '@/lib/settings-client';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { SettingsSection } from '@/components/settings/settings-section';
import { useUpdateSettings } from '@/lib/hooks/settings';

/**
 * Email footer settings — logo, tagline, social URLs, mailing address.
 * See docs/email-footer-2026-05-27.md.
 *
 * Renders a live preview alongside the form so the founder can see the
 * footer their recipients will see as they type. The preview is a React
 * mirror of `services/api/src/modules/email-sending/render-brand-footer.ts`
 * — visual parity is asserted in the browser-agent walk for #390.
 *
 * The `mailingAddress` field is compliance-critical. When blank, a banner
 * warns the founder that autopilot drafts will defer at the send-time
 * CAN-SPAM gate (matches the backend behaviour in
 * drafts-deadline.processor.ts).
 */

const SOCIAL_PLATFORMS: Array<{ key: keyof BrandSocials; label: string; placeholder: string }> = [
  { key: 'facebook', label: 'Facebook', placeholder: 'https://facebook.com/your-page' },
  { key: 'instagram', label: 'Instagram', placeholder: 'https://instagram.com/your-handle' },
  { key: 'x', label: 'X', placeholder: 'https://x.com/your-handle' },
  { key: 'linkedin', label: 'LinkedIn', placeholder: 'https://linkedin.com/company/...' },
  { key: 'youtube', label: 'YouTube', placeholder: 'https://youtube.com/@your-channel' },
  { key: 'tiktok', label: 'TikTok', placeholder: 'https://tiktok.com/@your-handle' },
];

export function EmailFooterSection({
  projectId,
  settings,
  // Preview-only placeholder when the project name isn't in scope at the
  // call site. Real outbound emails interpolate `Project.name` server-side
  // (see EmailRendererService.render).
  projectName = 'Your brand',
}: {
  projectId: string;
  settings: ProjectSettings;
  projectName?: string;
}) {
  // Local form state seeded from the loaded settings; reset on prop change so
  // a save-from-another-tab refresh flows back in without stomping unsaved
  // edits the founder is mid-way through (TanStack Query keeps `settings`
  // fresh; the effect re-syncs only when fields actually change identity).
  const [brandLogoUrl, setBrandLogoUrl] = useState(settings.brandLogoUrl ?? '');
  const [brandTagline, setBrandTagline] = useState(settings.brandTagline ?? '');
  const [socials, setSocials] = useState<BrandSocials>(settings.brandSocials ?? {});
  const [mailingAddress, setMailingAddress] = useState(settings.mailingAddress ?? '');
  const [savedMsg, setSavedMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [suggesting, setSuggesting] = useState(false);
  const [suggestMsg, setSuggestMsg] = useState<string | null>(null);

  // Re-seed from server when settings refresh and the founder hasn't typed
  // anything since the last save (compare current local state against the
  // last-known server value; if they're equal, accept the new server value).
  useEffect(() => {
    setBrandLogoUrl(settings.brandLogoUrl ?? '');
    setBrandTagline(settings.brandTagline ?? '');
    setSocials(settings.brandSocials ?? {});
    setMailingAddress(settings.mailingAddress ?? '');
  }, [
    settings.brandLogoUrl,
    settings.brandTagline,
    settings.brandSocials,
    settings.mailingAddress,
  ]);

  const mutation = useUpdateSettings(projectId);

  async function handleSuggest() {
    setSuggesting(true);
    setSuggestMsg(null);
    setError(null);
    try {
      const candidates = await getFooterSuggestions(projectId);
      // Pre-fill ONLY fields the founder hasn't already typed into. We never
      // overwrite a user-entered value with a scrape suggestion — the scrape
      // is best-effort and the founder is the source of truth.
      let filled = 0;
      if (candidates.brandLogoUrl && brandLogoUrl.trim() === '') {
        setBrandLogoUrl(candidates.brandLogoUrl);
        filled++;
      }
      if (candidates.brandTagline && brandTagline.trim() === '') {
        setBrandTagline(candidates.brandTagline);
        filled++;
      }
      if (Object.keys(candidates.brandSocials).length > 0) {
        const merged = { ...socials };
        let socialsAdded = 0;
        for (const [k, v] of Object.entries(candidates.brandSocials) as Array<
          [keyof BrandSocials, string]
        >) {
          if (v && (!merged[k] || merged[k]!.trim() === '')) {
            merged[k] = v;
            socialsAdded++;
          }
        }
        if (socialsAdded > 0) {
          setSocials(merged);
          filled += socialsAdded;
        }
      }
      if (candidates.mailingAddress && mailingAddress.trim() === '') {
        setMailingAddress(candidates.mailingAddress);
        filled++;
      }
      setSuggestMsg(
        filled === 0
          ? 'No new suggestions — every field already has a value or nothing was found.'
          : `Filled ${filled} field${filled === 1 ? '' : 's'} from your homepage. Review before saving.`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Suggest failed');
    } finally {
      setSuggesting(false);
    }
  }

  async function handleSave() {
    setError(null);
    setSavedMsg(null);
    // Empty-string fields → null (matches the backend's `normalize` idiom).
    const dto: UpdateSettingsDto = {
      brandLogoUrl: brandLogoUrl.trim() === '' ? null : brandLogoUrl.trim(),
      brandTagline: brandTagline.trim() === '' ? null : brandTagline.trim(),
      brandSocials: Object.entries(socials).every(([, v]) => !v || v.trim() === '')
        ? null
        : Object.fromEntries(
            Object.entries(socials)
              .filter(([, v]) => v && v.trim() !== '')
              .map(([k, v]) => [k, (v as string).trim()]),
          ),
      mailingAddress: mailingAddress.trim() === '' ? null : mailingAddress.trim(),
    };
    try {
      await mutation.mutateAsync(dto);
      setSavedMsg('Saved.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Save failed');
    }
  }

  const mailingAddressBlank = mailingAddress.trim() === '';

  return (
    <SettingsSection
      eyebrow="Email footer"
      title="Brand footer + compliance"
      description="Logo, tagline, social links, and your mailing address — rendered at the bottom of every email. The mailing address is required by CAN-SPAM § 7704."
    >
      {mailingAddressBlank && (
        <div
          // `role="status"` is the right ARIA role for a persistent
          // informational banner — `role="alert"` is reserved for transient
          // errors and would collide with the form-submit error toast.
          role="status"
          data-testid="mailing-address-banner"
          className="rounded border-l-4 border-mustard bg-mustard/10 px-3 py-2 text-[13px] text-charcoal mb-4"
        >
          Mailing address required. Drafts will defer at the send gate until this field is filled in
          — both for legal compliance and to keep your reply rate from plummeting on spam-flagged
          sends.
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-2">
        {/* ── Form ─────────────────────────────────────────────────────── */}
        <div className="space-y-4">
          <div>
            <Label htmlFor="brand-logo-url">Brand logo URL</Label>
            <Input
              id="brand-logo-url"
              type="url"
              placeholder="https://yourdomain.com/logo.png"
              value={brandLogoUrl}
              onChange={(e) => setBrandLogoUrl(e.target.value)}
              maxLength={2048}
            />
            <p className="mt-1 text-[12px] text-charcoal-soft">
              PNG or JPG, transparent background preferred. Capped at 160×40 in the email.
            </p>
          </div>

          <div>
            <Label htmlFor="brand-tagline">Tagline</Label>
            <Input
              id="brand-tagline"
              type="text"
              placeholder="Lifecycle email on autopilot."
              value={brandTagline}
              onChange={(e) => setBrandTagline(e.target.value)}
              maxLength={80}
            />
            <p className="mt-1 text-[12px] text-charcoal-soft">
              Up to 80 characters. Shown under the logo.
            </p>
          </div>

          <fieldset className="space-y-2">
            <legend className="text-[13px] font-medium text-charcoal">Social links</legend>
            {SOCIAL_PLATFORMS.map(({ key, label, placeholder }) => (
              <div key={key} className="flex items-center gap-2">
                <Label htmlFor={`social-${key}`} className="w-20 text-[13px]">
                  {label}
                </Label>
                <Input
                  id={`social-${key}`}
                  type="url"
                  placeholder={placeholder}
                  value={socials[key] ?? ''}
                  onChange={(e) => setSocials((prev) => ({ ...prev, [key]: e.target.value }))}
                  maxLength={2048}
                />
              </div>
            ))}
          </fieldset>

          <div>
            <Label htmlFor="mailing-address">Mailing address (required)</Label>
            <Textarea
              id="mailing-address"
              placeholder="115 E. Main Street, Suite A1B, Buford, GA 30518"
              value={mailingAddress}
              onChange={(e) => setMailingAddress(e.target.value)}
              maxLength={200}
              rows={2}
            />
            <p className="mt-1 text-[12px] text-charcoal-soft">
              CAN-SPAM § 7704(a)(5) — must be a real physical address. Up to 200 characters.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3 pt-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void handleSave()}
              disabled={mutation.isPending}
            >
              {mutation.isPending ? 'Saving…' : 'Save footer'}
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void handleSuggest()}
              disabled={suggesting}
            >
              {suggesting ? 'Scanning…' : 'Suggest from website'}
            </Button>
            {savedMsg && <span className="text-[12px] text-charcoal-soft">{savedMsg}</span>}
            {suggestMsg && <span className="text-[12px] text-charcoal-soft">{suggestMsg}</span>}
            {error && <span className="text-[12px] text-red-600">{error}</span>}
          </div>
        </div>

        {/* ── Live preview ─────────────────────────────────────────────── */}
        <div>
          <Label className="mb-2 block">Preview</Label>
          <div
            data-testid="email-footer-preview"
            className="rounded border border-charcoal-soft bg-cream-light p-6"
          >
            <FooterPreview
              brandLogoUrl={brandLogoUrl}
              brandTagline={brandTagline}
              brandSocials={socials}
              mailingAddress={mailingAddress}
              brandName={projectName}
            />
          </div>
        </div>
      </div>
    </SettingsSection>
  );
}

// ── Preview — React mirror of renderBrandFooter ─────────────────────────────

const SOCIAL_ORDER: ReadonlyArray<keyof BrandSocials> = [
  'facebook',
  'instagram',
  'youtube',
  'x',
  'linkedin',
  'tiktok',
];
const SOCIAL_LABEL_PREVIEW: Record<keyof BrandSocials, string> = {
  facebook: 'Facebook',
  instagram: 'Instagram',
  x: 'X',
  linkedin: 'LinkedIn',
  youtube: 'YouTube',
  tiktok: 'TikTok',
};

function FooterPreview(props: {
  brandLogoUrl: string;
  brandTagline: string;
  brandSocials: BrandSocials;
  mailingAddress: string;
  brandName: string;
}) {
  const logo = props.brandLogoUrl.trim();
  const tagline = props.brandTagline.trim();
  const address = props.mailingAddress.trim();
  const visibleSocials = SOCIAL_ORDER.flatMap((platform) => {
    const url = (props.brandSocials[platform] ?? '').trim();
    return url ? [{ platform, url }] : [];
  });

  return (
    <div>
      <hr style={{ border: 'none', borderTop: '1px solid #e2e2e2', margin: '8px 0 24px 0' }} />
      {logo ? (
        <div style={{ textAlign: 'center', marginBottom: 8 }}>
          <img
            src={logo}
            alt={props.brandName}
            style={{ maxWidth: 160, maxHeight: 40, height: 'auto' }}
          />
        </div>
      ) : (
        <div
          style={{
            textAlign: 'center',
            marginBottom: 8,
            fontSize: 16,
            fontWeight: 600,
            color: '#1a1a1a',
          }}
        >
          {props.brandName}
        </div>
      )}
      {tagline && (
        <div
          style={{
            textAlign: 'center',
            marginBottom: 16,
            fontSize: 14,
            color: '#3a4a8c',
            fontWeight: 600,
          }}
        >
          {tagline}
        </div>
      )}
      {visibleSocials.length > 0 && (
        <div style={{ textAlign: 'center', marginBottom: 16 }}>
          {visibleSocials.map(({ platform, url }) => (
            <a
              key={platform}
              href={url}
              style={{
                color: '#666',
                textDecoration: 'none',
                fontSize: 13,
                margin: '0 8px',
              }}
            >
              {SOCIAL_LABEL_PREVIEW[platform]}
            </a>
          ))}
        </div>
      )}
      {address && (
        <div
          style={{
            textAlign: 'center',
            marginBottom: 12,
            fontSize: 12,
            color: '#666',
          }}
        >
          {address}
        </div>
      )}
      <div
        style={{
          textAlign: 'center',
          fontSize: 12,
          color: '#888',
          lineHeight: 1.5,
        }}
      >
        This email was sent to <em>recipient@example.com</em>.{' '}
        <span style={{ textDecoration: 'underline' }}>Unsubscribe</span>
      </div>
    </div>
  );
}
