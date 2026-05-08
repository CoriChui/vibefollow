/**
 * ComponentSidebar — direct-edit panel for a single template's
 * Composition. Listing + slot-text editing + style-override editing +
 * add/remove of optional components, all via the /composition REST
 * routes (no chat, no confirmation tokens).
 *
 * Scope (v2):
 *   - Slot editor for every component type (Hero URL form, Eyebrow
 *     variant switcher, body paragraphs, cta label/url, signature, ps,
 *     standfirst, pull quote, bullet list).
 *   - Style-overrides editor — fontSize / fontStyle / fontWeight /
 *     color / paddingX / paddingY drawn from the bounded enum sets.
 *   - "Add" a vibe-allowed optional component with default slot data.
 *   - "Remove" optional components (required ones are blocked server-side).
 *
 * Uses the project's existing Sheet primitive for the slide-over chrome.
 */

import { useEffect, useState } from 'react';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { Label } from '@/components/ui/label';
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetClose } from '@/components/ui/sheet';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import {
  addComponent,
  getComposition,
  patchComponentSlot,
  patchComponentStyle,
  removeComponent,
  type AddableComponentType,
  type Component,
  type Composition,
  type ComponentType,
} from '@/lib/api/templates';

type Props = {
  projectId: string;
  templateId: string;
  templateName: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Notified when the composition changes — TemplatesGrid uses this to refetch
   *  the rendered preview iframe. */
  onCompositionChanged?: () => void;
};

// ── Vibe → addable optionals (mirrors VIBE_REGISTRY in the backend) ─────────

const ADDABLE_PER_VIBE: Record<string, AddableComponentType[]> = {
  editorial: ['eyebrow', 'title', 'standfirst', 'pull_quote', 'ps'],
  'branded-card': ['eyebrow', 'title', 'hero'],
  minimal: ['title', 'ps'],
  plain: ['title', 'ps'],
};

// Required types — never deletable, never addable (already present).
const REQUIRED_TYPES = new Set<ComponentType>([
  'preheader',
  'greeting',
  'cta',
  'signature',
  'footer',
]);

// Body-variant types — required (one of them must be present); not deletable.
const BODY_VARIANTS = new Set<ComponentType>(['body', 'body_with_drop_cap', 'bullet_list']);

const TYPE_LABELS: Record<ComponentType, string> = {
  preheader: 'Preheader',
  eyebrow: 'Eyebrow',
  title: 'Title',
  standfirst: 'Standfirst',
  hero: 'Hero',
  greeting: 'Greeting',
  body: 'Body',
  body_with_drop_cap: 'Body (drop-cap)',
  bullet_list: 'Bullet list',
  pull_quote: 'Pull quote',
  cta: 'CTA',
  signature: 'Signature',
  ps: 'PS',
  footer: 'Footer',
};

// ── Slot preview helpers ─────────────────────────────────────────────────────

function slotPreview(c: Component): string {
  switch (c.type) {
    case 'preheader':
    case 'title':
    case 'standfirst':
    case 'greeting':
    case 'ps':
      return typeof c.text === 'string' ? c.text : '';
    case 'eyebrow':
      if (c.variant === 'label') return typeof c.label === 'string' ? c.label : '';
      if (c.variant === 'logo') return typeof c.logoUrl === 'string' ? `🖼 ${c.logoUrl}` : '';
      return typeof c.brandName === 'string' ? c.brandName : '';
    case 'hero':
      return typeof c.imageUrl === 'string' ? `🖼 ${c.imageUrl}` : '';
    case 'body':
    case 'body_with_drop_cap': {
      const ps = (c.paragraphs as string[] | undefined) ?? [];
      return ps[0] ?? '';
    }
    case 'bullet_list': {
      const items = (c.items as string[] | undefined) ?? [];
      return items.map((i) => `• ${i}`).join('  ');
    }
    case 'pull_quote':
      return typeof c.quote === 'string' ? `"${c.quote}"` : '';
    case 'cta':
      return `${typeof c.label === 'string' ? c.label : ''} → ${typeof c.url === 'string' ? c.url : ''}`;
    case 'signature':
      return typeof c.name === 'string' ? c.name : '';
    case 'footer':
      return '(auto-rendered)';
  }
}

// ── Component ────────────────────────────────────────────────────────────────

export function ComponentSidebar({
  projectId,
  templateId,
  templateName,
  open,
  onOpenChange,
  onCompositionChanged,
}: Props) {
  const [composition, setComposition] = useState<Composition | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [pendingType, setPendingType] = useState<AddableComponentType | ''>('');
  const [busy, setBusy] = useState(false);

  // Load composition when sheet opens.
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    getComposition(projectId, templateId)
      .then((res) => {
        if (!cancelled) setComposition(res.data.composition);
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : String(err));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, projectId, templateId]);

  async function applyMutation(
    fn: () => Promise<{ data: { composition: Composition } }>,
  ): Promise<void> {
    setBusy(true);
    setError(null);
    try {
      const res = await fn();
      setComposition(res.data.composition);
      onCompositionChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  function isRemovable(c: Component): boolean {
    return !REQUIRED_TYPES.has(c.type) && !BODY_VARIANTS.has(c.type);
  }

  const addableForVibe = composition ? (ADDABLE_PER_VIBE[composition.vibe] ?? []) : [];

  const presentTypes = new Set(composition?.components.map((c) => c.type) ?? []);
  const availableToAdd = addableForVibe.filter((t) => !presentTypes.has(t));

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        id="component-sidebar"
        data-open={open ? 'true' : undefined}
        className="w-full sm:max-w-lg flex flex-col"
      >
        <SheetHeader>
          <div className="flex items-center justify-between gap-3 flex-1 min-w-0">
            <SheetTitle className="truncate">Edit components</SheetTitle>
            <SheetClose
              className="rounded-full h-6 w-6 grid place-items-center text-charcoal-soft hover:text-charcoal hover:bg-cream-warm transition-colors"
              aria-label="Close component editor"
            >
              ✕
            </SheetClose>
          </div>
          <p className="text-[11px] font-mono uppercase tracking-[0.1em] text-charcoal-soft">
            {templateName}
          </p>
        </SheetHeader>

        {error && (
          <div
            className="mx-5 my-2 px-3 py-2 rounded bg-rust/10 border border-rust/30 text-[12px] text-rust"
            role="alert"
          >
            {error}
          </div>
        )}

        <div className="flex-1 overflow-y-auto px-5 py-3 space-y-2" data-testid="component-list">
          {loading && <p className="text-sm text-charcoal-soft">Loading composition…</p>}
          {composition?.components.map((c) => (
            <ComponentRow
              key={c.id}
              component={c}
              expanded={editingId === c.id}
              busy={busy}
              removable={isRemovable(c)}
              onToggle={() => setEditingId(editingId === c.id ? null : c.id)}
              onSlotSave={async (slot) => {
                await applyMutation(() => patchComponentSlot(projectId, templateId, c.id, slot));
                setEditingId(null);
              }}
              onStyleSave={async (overrides) => {
                await applyMutation(() =>
                  patchComponentStyle(projectId, templateId, c.id, overrides, true),
                );
              }}
              onRemove={async () => {
                await applyMutation(() => removeComponent(projectId, templateId, c.id));
                if (editingId === c.id) setEditingId(null);
              }}
            />
          ))}
        </div>

        {composition && availableToAdd.length > 0 && (
          <div className="border-t border-line px-5 py-3 flex items-center gap-2">
            <Select
              value={pendingType}
              onValueChange={(v) => setPendingType(v as AddableComponentType)}
              disabled={busy}
            >
              <SelectTrigger className="flex-1" aria-label="Component type to add">
                <SelectValue placeholder="Add a component…" />
              </SelectTrigger>
              <SelectContent>
                {availableToAdd.map((t) => (
                  <SelectItem key={t} value={t}>
                    {TYPE_LABELS[t]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <button
              type="button"
              disabled={!pendingType || busy}
              onClick={() => {
                if (!pendingType) return;
                void applyMutation(() =>
                  addComponent(projectId, templateId, { type: pendingType }),
                ).then(() => setPendingType(''));
              }}
              className="rounded-pill bg-charcoal text-cream px-3 py-1.5 text-[11px] font-medium font-sans hover:bg-charcoal/85 disabled:opacity-50 disabled:cursor-not-allowed"
            >
              Add
            </button>
          </div>
        )}
      </SheetContent>
    </Sheet>
  );
}

// ── Component row (one per Component in the list) ────────────────────────────

interface ComponentRowProps {
  component: Component;
  expanded: boolean;
  busy: boolean;
  removable: boolean;
  onToggle: () => void;
  onSlotSave: (slot: { type: ComponentType } & Record<string, unknown>) => Promise<void>;
  onStyleSave: (overrides: Record<string, string>) => Promise<void>;
  onRemove: () => Promise<void>;
}

function ComponentRow({
  component: c,
  expanded,
  busy,
  removable,
  onToggle,
  onSlotSave,
  onStyleSave,
  onRemove,
}: ComponentRowProps) {
  return (
    <div
      className="rounded-[10px] border-[1.5px] border-line bg-cream-warm overflow-hidden text-sm"
      data-testid={`component-row-${c.type}`}
    >
      <button
        type="button"
        className="w-full flex items-center gap-2 px-3 py-2 text-left hover:bg-cream transition-colors"
        onClick={onToggle}
        aria-expanded={expanded}
      >
        <span className="text-[10px] text-charcoal-soft shrink-0" aria-hidden="true">
          {expanded ? '▾' : '▸'}
        </span>
        <span className="font-mono text-[11px] uppercase tracking-[0.1em] text-charcoal shrink-0">
          {TYPE_LABELS[c.type]}
        </span>
        <span className="flex-1 truncate text-[12px] text-charcoal-soft">{slotPreview(c)}</span>
        {removable && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              void onRemove();
            }}
            disabled={busy}
            className="font-mono text-[10px] uppercase tracking-[0.1em] text-rust hover:opacity-70 disabled:opacity-30"
            aria-label={`Remove ${TYPE_LABELS[c.type]} component`}
          >
            Remove
          </button>
        )}
      </button>

      {expanded && (
        <div className="border-t border-line px-3 py-3 space-y-4">
          <SlotEditor component={c} busy={busy} onSave={onSlotSave} />
          {c.type !== 'footer' && (
            <StyleOverridesEditor component={c} busy={busy} onSave={onStyleSave} />
          )}
        </div>
      )}
    </div>
  );
}

// ── Slot editor (inline form per component type) ─────────────────────────────

interface SlotEditorProps {
  component: Component;
  busy: boolean;
  onSave: (slot: { type: ComponentType } & Record<string, unknown>) => Promise<void>;
}

function SlotEditor({ component: c, busy, onSave }: SlotEditorProps) {
  if (c.type === 'footer') {
    return (
      <p className="text-[11px] text-charcoal-soft">
        Footer is auto-rendered from project settings; no slot data to edit here.
      </p>
    );
  }
  if (c.type === 'eyebrow') {
    return <EyebrowSlotEditor component={c} busy={busy} onSave={onSave} />;
  }
  return <TextSlotEditor component={c} busy={busy} onSave={onSave} />;
}

function TextSlotEditor({ component: c, busy, onSave }: SlotEditorProps) {
  const [draft, setDraft] = useState<Record<string, unknown>>(initialDraft(c));

  function setField(key: string, value: unknown): void {
    setDraft((d) => ({ ...d, [key]: value }));
  }

  async function save(): Promise<void> {
    await onSave({ type: c.type, ...draft });
  }

  return (
    <div className="space-y-2">
      {renderFields(c, draft, setField)}
      <button
        type="button"
        disabled={busy}
        onClick={() => {
          void save();
        }}
        className="rounded-pill bg-charcoal text-cream px-3 py-1.5 text-[11px] font-medium font-sans hover:bg-charcoal/85 disabled:opacity-50 disabled:cursor-not-allowed"
      >
        {busy ? 'Saving…' : 'Save'}
      </button>
    </div>
  );
}

function initialDraft(c: Component): Record<string, unknown> {
  switch (c.type) {
    case 'preheader':
    case 'title':
    case 'standfirst':
    case 'greeting':
    case 'ps':
      return { text: c.text ?? '' };
    case 'body':
    case 'body_with_drop_cap':
      return { paragraphs: c.paragraphs ?? [] };
    case 'bullet_list':
      return { items: c.items ?? [], intro: c.intro ?? '' };
    case 'pull_quote':
      return { quote: c.quote ?? '', attribution: c.attribution ?? '' };
    case 'cta':
      return { variant: c.variant, label: c.label ?? '', url: c.url ?? '' };
    case 'signature':
      return { name: c.name ?? '', role: c.role ?? '' };
    case 'hero':
      return { imageUrl: c.imageUrl ?? '', alt: c.alt ?? '', linkUrl: c.linkUrl ?? '' };
    default:
      return {};
  }
}

function renderFields(
  c: Component,
  draft: Record<string, unknown>,
  setField: (key: string, value: unknown) => void,
): React.ReactNode {
  switch (c.type) {
    case 'preheader':
    case 'title':
    case 'standfirst':
    case 'greeting':
    case 'ps':
      return (
        <Textarea
          value={(draft.text as string) ?? ''}
          onChange={(e) => setField('text', e.currentTarget.value)}
          placeholder={TYPE_LABELS[c.type]}
          rows={2}
        />
      );
    case 'body':
    case 'body_with_drop_cap': {
      const paragraphs = ((draft.paragraphs as string[]) ?? []).join('\n\n');
      return (
        <Textarea
          value={paragraphs}
          onChange={(e) =>
            setField(
              'paragraphs',
              e.currentTarget.value
                .split(/\n{2,}/)
                .map((p) => p.trim())
                .filter((p) => p.length > 0),
            )
          }
          placeholder="Body paragraphs (separate paragraphs with a blank line)"
          rows={6}
        />
      );
    }
    case 'bullet_list': {
      const items = ((draft.items as string[]) ?? []).join('\n');
      return (
        <>
          <Input
            value={(draft.intro as string) ?? ''}
            onChange={(e) => setField('intro', e.currentTarget.value)}
            placeholder="Optional intro line"
          />
          <Textarea
            value={items}
            onChange={(e) =>
              setField(
                'items',
                e.currentTarget.value
                  .split('\n')
                  .map((p) => p.trim())
                  .filter((p) => p.length > 0),
              )
            }
            placeholder="Bullet items (one per line)"
            rows={5}
          />
        </>
      );
    }
    case 'pull_quote':
      return (
        <>
          <Textarea
            value={(draft.quote as string) ?? ''}
            onChange={(e) => setField('quote', e.currentTarget.value)}
            placeholder="Quote"
            rows={3}
          />
          <Input
            value={(draft.attribution as string) ?? ''}
            onChange={(e) => setField('attribution', e.currentTarget.value)}
            placeholder="Attribution (optional)"
          />
        </>
      );
    case 'cta':
      return (
        <>
          <Input
            value={(draft.label as string) ?? ''}
            onChange={(e) => setField('label', e.currentTarget.value)}
            placeholder="Button label"
          />
          <Input
            value={(draft.url as string) ?? ''}
            onChange={(e) => setField('url', e.currentTarget.value)}
            placeholder="Click-through URL"
          />
        </>
      );
    case 'signature':
      return (
        <>
          <Input
            value={(draft.name as string) ?? ''}
            onChange={(e) => setField('name', e.currentTarget.value)}
            placeholder="Name"
          />
          <Input
            value={(draft.role as string) ?? ''}
            onChange={(e) => setField('role', e.currentTarget.value)}
            placeholder="Role / title (optional)"
          />
        </>
      );
    case 'hero':
      return (
        <>
          <Input
            value={(draft.imageUrl as string) ?? ''}
            onChange={(e) => setField('imageUrl', e.currentTarget.value)}
            placeholder="Image URL (https://…)"
          />
          <Input
            value={(draft.alt as string) ?? ''}
            onChange={(e) => setField('alt', e.currentTarget.value)}
            placeholder="Alt text (for accessibility + clients that block images)"
          />
          <Input
            value={(draft.linkUrl as string) ?? ''}
            onChange={(e) => setField('linkUrl', e.currentTarget.value)}
            placeholder="Click-through URL (optional)"
          />
        </>
      );
    default:
      return null;
  }
}

// ── Eyebrow editor (variant switcher + conditional fields) ───────────────────

function EyebrowSlotEditor({ component: c, busy, onSave }: SlotEditorProps) {
  const initialVariant = (c.variant as 'label' | 'logo' | 'brand_name' | undefined) ?? 'label';
  const [variant, setVariant] = useState<'label' | 'logo' | 'brand_name'>(initialVariant);
  const [label, setLabel] = useState<string>(typeof c.label === 'string' ? c.label : '');
  const [logoUrl, setLogoUrl] = useState<string>(typeof c.logoUrl === 'string' ? c.logoUrl : '');
  const [logoAlt, setLogoAlt] = useState<string>(typeof c.logoAlt === 'string' ? c.logoAlt : '');
  const [brandName, setBrandName] = useState<string>(
    typeof c.brandName === 'string' ? c.brandName : '',
  );

  async function save(): Promise<void> {
    const slot: { type: ComponentType } & Record<string, unknown> = { type: c.type, variant };
    if (variant === 'label') slot.label = label;
    else if (variant === 'logo') {
      slot.logoUrl = logoUrl;
      slot.logoAlt = logoAlt;
    } else slot.brandName = brandName;
    await onSave(slot);
  }

  return (
    <div className="space-y-2">
      <RadioGroup
        value={variant}
        onValueChange={(v) => setVariant(v as 'label' | 'logo' | 'brand_name')}
        className="flex flex-wrap gap-3"
      >
        <div className="flex items-center gap-1.5">
          <RadioGroupItem value="label" id={`eyebrow-${c.id}-label`} />
          <Label
            htmlFor={`eyebrow-${c.id}-label`}
            className="text-[11px] font-mono uppercase tracking-[0.1em]"
          >
            Label
          </Label>
        </div>
        <div className="flex items-center gap-1.5">
          <RadioGroupItem value="logo" id={`eyebrow-${c.id}-logo`} />
          <Label
            htmlFor={`eyebrow-${c.id}-logo`}
            className="text-[11px] font-mono uppercase tracking-[0.1em]"
          >
            Logo
          </Label>
        </div>
        <div className="flex items-center gap-1.5">
          <RadioGroupItem value="brand_name" id={`eyebrow-${c.id}-brand_name`} />
          <Label
            htmlFor={`eyebrow-${c.id}-brand_name`}
            className="text-[11px] font-mono uppercase tracking-[0.1em]"
          >
            Brand name
          </Label>
        </div>
      </RadioGroup>

      {variant === 'label' && (
        <Input
          value={label}
          onChange={(e) => setLabel(e.currentTarget.value)}
          placeholder="Label text (e.g. DISPATCH)"
        />
      )}
      {variant === 'logo' && (
        <>
          <Input
            value={logoUrl}
            onChange={(e) => setLogoUrl(e.currentTarget.value)}
            placeholder="Logo URL (https://…)"
          />
          <Input
            value={logoAlt}
            onChange={(e) => setLogoAlt(e.currentTarget.value)}
            placeholder="Alt text (optional)"
          />
        </>
      )}
      {variant === 'brand_name' && (
        <Input
          value={brandName}
          onChange={(e) => setBrandName(e.currentTarget.value)}
          placeholder="Brand name (e.g. StartClaw)"
        />
      )}

      <button
        type="button"
        disabled={busy}
        onClick={() => {
          void save();
        }}
        className="rounded-pill bg-charcoal text-cream px-3 py-1.5 text-[11px] font-medium font-sans hover:bg-charcoal/85 disabled:opacity-50 disabled:cursor-not-allowed"
      >
        {busy ? 'Saving…' : 'Save'}
      </button>
    </div>
  );
}

// ── Style overrides editor ───────────────────────────────────────────────────
//
// Six controls covering the high-frequency cases. The chat path (and
// the underlying ComponentPatchService) accepts the full 22-property
// allowlist; the sidebar's surface is intentionally narrower so the
// founder doesn't drown in options. Reach for the chat agent for the
// long tail.

const FONT_SIZES = ['12px', '14px', '16px', '18px', '22px', '28px', '32px', '40px'] as const;
const FONT_STYLES = ['normal', 'italic'] as const;
const FONT_WEIGHTS = ['400', '500', '600', '700'] as const;
const SPACING = ['0', 'xs', 'sm', 'md', 'lg', 'xl', '2xl'] as const;

const UNSET = '—';

function StyleOverridesEditor({
  component: c,
  busy,
  onSave,
}: {
  component: Component;
  busy: boolean;
  onSave: (overrides: Record<string, string>) => Promise<void>;
}) {
  const overrides = (c.styleOverrides as Record<string, string> | undefined) ?? {};
  const [fontSize, setFontSize] = useState<string>(overrides.fontSize ?? UNSET);
  const [fontStyle, setFontStyle] = useState<string>(overrides.fontStyle ?? UNSET);
  const [fontWeight, setFontWeight] = useState<string>(overrides.fontWeight ?? UNSET);
  const [color, setColor] = useState<string>(overrides.color ?? '');
  const [paddingX, setPaddingX] = useState<string>(overrides.paddingX ?? UNSET);
  const [paddingY, setPaddingY] = useState<string>(overrides.paddingY ?? UNSET);

  async function save(): Promise<void> {
    const next: Record<string, string> = {};
    if (fontSize !== UNSET) next.fontSize = fontSize;
    if (fontStyle !== UNSET) next.fontStyle = fontStyle;
    if (fontWeight !== UNSET) next.fontWeight = fontWeight;
    if (color && /^#[0-9A-Fa-f]{6}$/.test(color)) next.color = color;
    if (paddingX !== UNSET) next.paddingX = paddingX;
    if (paddingY !== UNSET) next.paddingY = paddingY;
    await onSave(next);
  }

  return (
    <details className="rounded-[8px] border border-line bg-cream/40">
      <summary
        className="px-2 py-1.5 cursor-pointer font-mono text-[10px] uppercase tracking-[0.1em] text-charcoal-soft"
        data-testid={`style-toggle-${c.type}`}
      >
        Style overrides
      </summary>
      <div className="px-2 py-2 grid grid-cols-2 gap-2">
        <StyleSelect
          label="Font size"
          value={fontSize}
          onChange={setFontSize}
          options={FONT_SIZES}
        />
        <StyleSelect
          label="Font style"
          value={fontStyle}
          onChange={setFontStyle}
          options={FONT_STYLES}
        />
        <StyleSelect
          label="Font weight"
          value={fontWeight}
          onChange={setFontWeight}
          options={FONT_WEIGHTS}
        />
        <div className="flex flex-col gap-1">
          <Label
            htmlFor={`style-color-${c.id}`}
            className="text-[10px] font-mono uppercase tracking-[0.1em] text-charcoal-soft"
          >
            Color
          </Label>
          <Input
            id={`style-color-${c.id}`}
            value={color}
            onChange={(e) => setColor(e.currentTarget.value)}
            placeholder="#1F2937"
          />
        </div>
        <StyleSelect label="Padding X" value={paddingX} onChange={setPaddingX} options={SPACING} />
        <StyleSelect label="Padding Y" value={paddingY} onChange={setPaddingY} options={SPACING} />
        <div className="col-span-2">
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              void save();
            }}
            className="rounded-pill bg-charcoal text-cream px-3 py-1.5 text-[11px] font-medium font-sans hover:bg-charcoal/85 disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {busy ? 'Saving…' : 'Save styles'}
          </button>
        </div>
      </div>
    </details>
  );
}

function StyleSelect({
  label,
  value,
  onChange,
  options,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: readonly string[];
}) {
  return (
    <div className="flex flex-col gap-1">
      <Label className="text-[10px] font-mono uppercase tracking-[0.1em] text-charcoal-soft">
        {label}
      </Label>
      <Select value={value} onValueChange={onChange}>
        <SelectTrigger aria-label={label}>
          <SelectValue placeholder={UNSET} />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={UNSET}>{UNSET} (unset)</SelectItem>
          {options.map((o) => (
            <SelectItem key={o} value={o}>
              {o}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}
