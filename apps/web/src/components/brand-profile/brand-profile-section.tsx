/**
 * BrandProfileSection — settings section for viewing and editing the active brand profile.
 *
 * View mode: swatches, typography previews, vibe/image chips, voice samples, provenance line.
 * Edit mode: swatch inputs, font inputs, voice sample inputs, vibe select.
 * Re-scan: POST /recapture, polls GET every 3s until capturedVersion increments.
 *
 * Date formatting via Luxon through date-utils.ts (never new Date(string) per CLAUDE.md).
 */

import { useEffect, useRef, useState } from 'react';
import { DateTime } from 'luxon';
import { Pill } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  getBrandProfile,
  recaptureBrandProfile,
  updateBrandProfile,
  type BrandProfile,
  type BrandPalette,
  type BrandTypography,
  type BrandVoiceTokens,
  type BrandVibe,
} from '@/lib/brand-profile-client';
import { SwatchInput } from './swatch-input';

// ── Helpers ───────────────────────────────────────────────────────────────────

const HEX_RE = /^#[0-9A-Fa-f]{6}$/;
const RESCAN_POLL_MS = 3_000;
const RESCAN_MAX_MS = 60_000;

/** Format capturedAt ISO string as relative time via Luxon. Never uses new Date(string). */
function relativeTime(iso: string | null): string {
  if (!iso) return '';
  const dt = DateTime.fromISO(iso);
  if (!dt.isValid) return iso;
  return dt.toRelative() ?? iso;
}

// ── Edit form state ────────────────────────────────────────────────────────────

interface EditState {
  primary: string;
  secondary: string;
  accent: string;
  neutral: string;
  displayFont: string;
  bodyFont: string;
  voiceSample0: string;
  voiceSample1: string;
  voiceSample2: string;
  vibe: BrandVibe;
}

function profileToEditState(bp: BrandProfile): EditState {
  const vs = bp.voiceTokens as BrandVoiceTokens;
  return {
    primary: bp.palette.primary,
    secondary: bp.palette.secondary,
    accent: bp.palette.accent,
    neutral: bp.palette.neutral,
    displayFont: bp.typography.display ?? '',
    bodyFont: bp.typography.body ?? '',
    voiceSample0: vs.voiceSamples?.[0] ?? '',
    voiceSample1: vs.voiceSamples?.[1] ?? '',
    voiceSample2: vs.voiceSamples?.[2] ?? '',
    vibe: bp.vibe,
  };
}

function isEditStateValid(s: EditState): boolean {
  return (
    HEX_RE.test(s.primary) &&
    HEX_RE.test(s.secondary) &&
    HEX_RE.test(s.accent) &&
    HEX_RE.test(s.neutral)
  );
}

// ── Sub-components ─────────────────────────────────────────────────────────────

function SwatchRow({ palette }: { palette: BrandPalette }) {
  const swatches: Array<{ key: keyof BrandPalette; label: string }> = [
    { key: 'primary', label: 'Primary' },
    { key: 'secondary', label: 'Secondary' },
    { key: 'accent', label: 'Accent' },
    { key: 'neutral', label: 'Neutral' },
  ];

  return (
    <div className="flex flex-wrap gap-4">
      {swatches.map(({ key, label }) => (
        <div key={key} className="flex flex-col items-center gap-1">
          <span
            className="rounded-sm border border-charcoal/30"
            style={{ width: 40, height: 40, backgroundColor: palette[key] }}
            aria-label={`${label} color: ${palette[key]}`}
          />
          <span className="font-mono text-[11px] text-charcoal-soft uppercase">{label}</span>
          <span className="font-mono text-[11px] text-charcoal">{palette[key]}</span>
        </div>
      ))}
    </div>
  );
}

// ── Main component ─────────────────────────────────────────────────────────────

interface BrandProfileSectionProps {
  projectId: string;
}

export function BrandProfileSection({ projectId }: BrandProfileSectionProps) {
  const [active, setActive] = useState<BrandProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Re-scan state
  const [rescanning, setRescanning] = useState(false);
  const [rescanError, setRescanError] = useState<string | null>(null);
  const rescanPollRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const rescanStartRef = useRef<number>(0);

  // Edit state
  const [editMode, setEditMode] = useState(false);
  const [editState, setEditState] = useState<EditState | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  // ── Load ──────────────────────────────────────────────────────────────────

  useEffect(() => {
    let cancelled = false;
    void getBrandProfile(projectId)
      .then((res) => {
        if (!cancelled) setActive(res.active);
      })
      .catch((err) => {
        if (!cancelled)
          setLoadError(err instanceof Error ? err.message : 'Failed to load brand profile');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [projectId]);

  // ── Cleanup poll on unmount ────────────────────────────────────────────────

  useEffect(() => {
    return () => {
      if (rescanPollRef.current) clearInterval(rescanPollRef.current);
    };
  }, []);

  // ── Re-scan ────────────────────────────────────────────────────────────────

  async function handleRescan() {
    setRescanError(null);
    setRescanning(true);
    rescanStartRef.current = Date.now();

    // Two cases:
    //   1) No active profile yet (first scan) — `prevVersion` is 0; we poll
    //      until ANY active profile appears.
    //   2) Active profile present (re-scan) — poll until capturedVersion
    //      increments past the stored value.
    const prevVersion = active?.capturedVersion ?? 0;

    // Send the URL only when it's an actual URL — `'manual_edit'` is the
    // sentinel the backend writes when the active profile came from a
    // founder hand-edit, and forwarding it as `url` would fail server-side
    // validation. The backend falls back to the most recent auto-captured
    // URL across history (or the project's onboarding url) when we omit `url`.
    const capturedUrl = active?.capturedFromUrl;
    const isRealUrl = capturedUrl && capturedUrl !== 'manual_edit';

    try {
      await recaptureBrandProfile(projectId, { url: isRealUrl ? capturedUrl : undefined });
    } catch (err) {
      setRescanError(err instanceof Error ? err.message : 'Re-scan failed');
      setRescanning(false);
      return;
    }

    // Poll GET until capturedVersion increments OR (in the first-scan case)
    // an active profile appears at all.
    rescanPollRef.current = setInterval(() => {
      const elapsed = Date.now() - rescanStartRef.current;
      if (elapsed > RESCAN_MAX_MS) {
        clearInterval(rescanPollRef.current!);
        rescanPollRef.current = null;
        setRescanning(false);
        setRescanError('Re-scan timed out. Refresh the page to see the latest version.');
        return;
      }

      void getBrandProfile(projectId)
        .then((res) => {
          if (res.active && res.active.capturedVersion > prevVersion) {
            clearInterval(rescanPollRef.current!);
            rescanPollRef.current = null;
            setActive(res.active);
            setRescanning(false);
          }
        })
        .catch(() => {
          // Tolerate transient poll errors
        });
    }, RESCAN_POLL_MS);
  }

  // ── Edit ───────────────────────────────────────────────────────────────────

  function enterEditMode() {
    if (!active) return;
    setEditState(profileToEditState(active));
    setSaveError(null);
    setEditMode(true);
  }

  function cancelEdit() {
    setEditMode(false);
    setEditState(null);
    setSaveError(null);
  }

  async function handleSave() {
    if (!editState || !isEditStateValid(editState)) return;
    setSaveError(null);
    setSaving(true);
    try {
      const updated = await updateBrandProfile(projectId, {
        palette: {
          primary: editState.primary,
          secondary: editState.secondary,
          accent: editState.accent,
          neutral: editState.neutral,
        },
        typography: {
          display: editState.displayFont || undefined,
          body: editState.bodyFont || undefined,
        },
        voiceTokens: {
          voiceSamples: [
            editState.voiceSample0,
            editState.voiceSample1,
            editState.voiceSample2,
          ].filter(Boolean),
        },
        vibe: editState.vibe,
      });
      setActive(updated);
      setEditMode(false);
      setEditState(null);
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : 'Failed to save');
    } finally {
      setSaving(false);
    }
  }

  function setEdit<K extends keyof EditState>(key: K, value: EditState[K]) {
    setEditState((prev) => (prev ? { ...prev, [key]: value } : prev));
  }

  // ── Render ─────────────────────────────────────────────────────────────────

  if (loading) {
    return <p className="text-sm text-charcoal-soft font-mono">Loading brand profile…</p>;
  }

  if (loadError) {
    return (
      <p className="text-sm text-rust" role="alert">
        {loadError}
      </p>
    );
  }

  if (!active) {
    return (
      <div className="space-y-3">
        <p className="text-[13px] text-charcoal-soft">
          No brand profile yet. Run your first capture to extract your brand&apos;s visual and voice
          DNA from your landing page.
        </p>
        <button
          type="button"
          onClick={() => {
            void handleRescan();
          }}
          disabled={rescanning}
          className="rounded-pill bg-charcoal text-cream px-4 py-1.5 text-[12px] font-medium font-sans hover:bg-charcoal/85 disabled:opacity-50 disabled:cursor-not-allowed"
          aria-label="Capture brand profile for the first time"
          data-testid="brand-profile-first-capture"
        >
          {rescanning ? 'Capturing… (this can take ~30s)' : 'Capture brand profile now'}
        </button>
        {rescanError && (
          <p className="text-xs text-rust" role="alert">
            {rescanError}
          </p>
        )}
      </div>
    );
  }

  const voiceSamples = (active.voiceTokens as BrandVoiceTokens).voiceSamples ?? [];
  const typography = active.typography as BrandTypography;

  // ── View mode ──────────────────────────────────────────────────────────────

  if (!editMode) {
    return (
      <div className="space-y-6" aria-label="Brand profile view">
        {/* Palette swatches */}
        <div className="space-y-2">
          <p className="text-[11px] font-mono uppercase tracking-[0.12em] text-charcoal-soft">
            Palette
          </p>
          <SwatchRow palette={active.palette} />
        </div>

        {/* Typography previews */}
        {typography.display && (
          <div className="space-y-1">
            <p className="text-[11px] font-mono uppercase tracking-[0.12em] text-charcoal-soft">
              Display font
            </p>
            <p className="text-[18px] text-charcoal" style={{ fontFamily: typography.display }}>
              The quick brown fox jumps over the lazy dog
            </p>
          </div>
        )}
        {typography.body && (
          <div className="space-y-1">
            <p className="text-[11px] font-mono uppercase tracking-[0.12em] text-charcoal-soft">
              Body font
            </p>
            <p
              className="text-[14px] text-charcoal leading-[1.6]"
              style={{ fontFamily: typography.body }}
            >
              Lorem ipsum dolor sit amet, consectetur adipiscing elit. Vestibulum ante ipsum primis
              in faucibus orci luctus et ultrices posuere cubilia curae.
            </p>
          </div>
        )}

        {/* Chips */}
        <div className="flex flex-wrap items-center gap-2">
          <Pill variant="default">{active.vibe}</Pill>
          {(active.imageHints as { hero?: string }).hero && (
            <Pill variant="secondary">{(active.imageHints as { hero: string }).hero}</Pill>
          )}
        </div>

        {/* Voice samples */}
        {voiceSamples.length > 0 && (
          <div className="space-y-2">
            <p className="text-[11px] font-mono uppercase tracking-[0.12em] text-charcoal-soft">
              Voice samples
            </p>
            <div className="space-y-2">
              {voiceSamples.slice(0, 3).map((sample, i) => (
                <blockquote
                  key={i}
                  className="border-l-2 border-teal pl-3 italic text-[13px] text-charcoal-soft"
                >
                  {sample}
                </blockquote>
              ))}
            </div>
          </div>
        )}

        {/* Provenance */}
        <p className="text-[11px] font-mono text-charcoal-soft">
          {active.capturedFromUrl && active.capturedFromUrl !== 'manual_edit'
            ? `Captured from ${active.capturedFromUrl} · `
            : 'Manual edit · '}
          v{active.capturedVersion}
          {active.capturedAt ? ` · ${relativeTime(active.capturedAt)}` : ''}
        </p>

        {/* Action row */}
        <div className="flex items-center gap-3 pt-1">
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => {
              void handleRescan();
            }}
            disabled={rescanning}
            aria-label="Re-scan brand profile"
          >
            {rescanning ? 'Re-scanning…' : `Re-scan brand`}
          </Button>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={enterEditMode}
            aria-label="Edit brand profile"
          >
            Edit
          </Button>
        </div>

        {rescanError && (
          <p className="text-xs text-rust" role="alert">
            {rescanError}
          </p>
        )}
      </div>
    );
  }

  // ── Edit mode ──────────────────────────────────────────────────────────────

  if (!editState) return null;
  const valid = isEditStateValid(editState);

  return (
    <div className="space-y-6" aria-label="Brand profile edit form">
      {/* Palette inputs */}
      <div className="space-y-2">
        <p className="text-[11px] font-mono uppercase tracking-[0.12em] text-charcoal-soft">
          Palette
        </p>
        <div className="flex flex-wrap gap-4">
          <SwatchInput
            label="Primary"
            value={editState.primary}
            onChange={(v) => setEdit('primary', v)}
            disabled={saving}
          />
          <SwatchInput
            label="Secondary"
            value={editState.secondary}
            onChange={(v) => setEdit('secondary', v)}
            disabled={saving}
          />
          <SwatchInput
            label="Accent"
            value={editState.accent}
            onChange={(v) => setEdit('accent', v)}
            disabled={saving}
          />
          <SwatchInput
            label="Neutral"
            value={editState.neutral}
            onChange={(v) => setEdit('neutral', v)}
            disabled={saving}
          />
        </div>
      </div>

      {/* Typography */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div>
          <Label
            htmlFor="bp-display-font"
            className="text-[11px] font-mono uppercase tracking-[0.1em] text-charcoal-soft"
          >
            Display font
          </Label>
          <Input
            id="bp-display-font"
            type="text"
            value={editState.displayFont}
            onChange={(e) => setEdit('displayFont', e.target.value)}
            disabled={saving}
            placeholder="Inter"
            className="mt-1 h-8 font-mono text-sm"
            aria-label="Display font"
          />
        </div>
        <div>
          <Label
            htmlFor="bp-body-font"
            className="text-[11px] font-mono uppercase tracking-[0.1em] text-charcoal-soft"
          >
            Body font
          </Label>
          <Input
            id="bp-body-font"
            type="text"
            value={editState.bodyFont}
            onChange={(e) => setEdit('bodyFont', e.target.value)}
            disabled={saving}
            placeholder="Georgia"
            className="mt-1 h-8 font-mono text-sm"
            aria-label="Body font"
          />
        </div>
      </div>

      {/* Voice samples */}
      <div className="space-y-2">
        <p className="text-[11px] font-mono uppercase tracking-[0.12em] text-charcoal-soft">
          Voice samples (max 120 chars each)
        </p>
        {([0, 1, 2] as const).map((i) => {
          const key = `voiceSample${i}` as 'voiceSample0' | 'voiceSample1' | 'voiceSample2';
          return (
            <Input
              key={i}
              type="text"
              value={editState[key]}
              onChange={(e) => setEdit(key, e.target.value)}
              disabled={saving}
              maxLength={120}
              placeholder={`Voice sample ${i + 1}`}
              className="h-8 font-mono text-sm"
              aria-label={`Voice sample ${i + 1}`}
            />
          );
        })}
      </div>

      {/* Look & feel (internal field name `vibe` preserved for the API contract) */}
      <div>
        <Label
          htmlFor="bp-vibe"
          className="text-[11px] font-mono uppercase tracking-[0.1em] text-charcoal-soft"
        >
          Look &amp; feel
        </Label>
        <Select
          value={editState.vibe}
          onValueChange={(value) => setEdit('vibe', value as BrandVibe)}
          disabled={saving}
        >
          <SelectTrigger
            id="bp-vibe"
            className="mt-1 w-auto min-w-[180px] font-mono"
            aria-label="Brand look and feel"
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="minimal">Minimal — small component set</SelectItem>
            <SelectItem value="branded_card">Branded card — hero + CTA</SelectItem>
            <SelectItem value="editorial">Editorial — long-form layout</SelectItem>
            <SelectItem value="plain">Plain letter — no editing affordances</SelectItem>
          </SelectContent>
        </Select>
        <p className="text-[11px] text-charcoal-soft mt-1.5 max-w-[420px]">
          Pick <span className="font-mono">Plain letter</span> when you want short, human-tone
          emails without the in-app component editor — the AI still drafts them, and you can edit
          via chat. The other vibes expose the component overlay for direct edits.
        </p>
      </div>

      {/* Save / Cancel */}
      <div className="flex items-center gap-3 pt-1">
        <Button
          type="button"
          variant="primary"
          size="sm"
          onClick={() => {
            void handleSave();
          }}
          disabled={!valid || saving}
          aria-label="Save brand profile"
        >
          {saving ? 'Saving…' : 'Save'}
        </Button>
        <Button
          type="button"
          variant="secondary"
          size="sm"
          onClick={cancelEdit}
          disabled={saving}
          aria-label="Cancel brand profile edit"
        >
          Cancel
        </Button>
      </div>

      {saveError && (
        <p className="text-xs text-rust" role="alert">
          {saveError}
        </p>
      )}
    </div>
  );
}
