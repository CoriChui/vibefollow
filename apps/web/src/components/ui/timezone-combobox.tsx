/**
 * Searchable timezone picker.
 *
 * The IANA timezone list is ~420 entries — a vanilla `<Select>` becomes
 * unusable past the first few keystrokes. This combobox renders an input
 * that doubles as the search field and the trigger; typing filters the
 * popover list inline.
 *
 * Behaviour:
 *   - Focus the input → list opens.
 *   - Type → list filters case-insensitively across the full timezone
 *     identifier (e.g. typing "tash" surfaces "Asia/Tashkent").
 *   - Arrow up/down → move highlight; Enter selects; Escape closes.
 *   - Click outside → closes; the field reverts to the last selected
 *     value if the input text didn't match an option.
 *
 * Not wired through a generic Combobox primitive because the timezone
 * field is the only consumer right now (per the form-element rule in
 * apps/web/CLAUDE.md, we prefer named primitives over generic ones until
 * a third consumer appears).
 */
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Input } from './input';
import { cn } from '@/lib/utils';

interface TimezoneComboboxProps {
  value: string;
  onChange: (next: string) => void;
  options: ReadonlyArray<string>;
  placeholder?: string;
  /** Forwarded to the input for accessibility / form labelling. */
  id?: string;
  ariaLabel?: string;
  className?: string;
}

const MAX_VISIBLE = 80;

export function TimezoneCombobox({
  value,
  onChange,
  options,
  placeholder = 'Search timezones…',
  id,
  ariaLabel,
  className,
}: TimezoneComboboxProps) {
  const reactId = useId();
  const inputId = id ?? `tz-combobox-${reactId}`;
  const listboxId = `${inputId}-list`;

  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState(value);
  const [highlight, setHighlight] = useState(0);

  const wrapRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);

  // Keep the visible input text in sync with the external `value` when the
  // popover is closed. While typing we don't sync — the user is searching.
  useEffect(() => {
    if (!open) setQuery(value);
  }, [value, open]);

  // Click outside closes; on close, revert to the last committed value if
  // the user typed something that didn't end up matching anything.
  useEffect(() => {
    if (!open) return;
    function onDown(e: MouseEvent) {
      if (!wrapRef.current) return;
      if (e.target instanceof Node && wrapRef.current.contains(e.target)) return;
      setOpen(false);
      setQuery(value);
    }
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open, value]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return options.slice(0, MAX_VISIBLE);
    return options.filter((opt) => opt.toLowerCase().includes(q)).slice(0, MAX_VISIBLE);
  }, [options, query]);

  // Keep the highlighted item in bounds + visible.
  useEffect(() => {
    if (highlight >= filtered.length) setHighlight(Math.max(0, filtered.length - 1));
  }, [filtered.length, highlight]);

  useEffect(() => {
    if (!open) return;
    const node = listRef.current?.children[highlight];
    if (node && node instanceof HTMLElement) {
      node.scrollIntoView({ block: 'nearest' });
    }
  }, [highlight, open]);

  function commit(option: string) {
    onChange(option);
    setQuery(option);
    setOpen(false);
    inputRef.current?.blur();
  }

  function onKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (!open) setOpen(true);
      setHighlight((h) => Math.min(h + 1, filtered.length - 1));
      return;
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      setHighlight((h) => Math.max(h - 1, 0));
      return;
    }
    if (e.key === 'Enter') {
      e.preventDefault();
      const pick = filtered[highlight];
      if (pick) commit(pick);
      return;
    }
    if (e.key === 'Escape') {
      e.preventDefault();
      setOpen(false);
      setQuery(value);
      inputRef.current?.blur();
    }
  }

  return (
    <div ref={wrapRef} className={cn('relative', className)}>
      <Input
        ref={inputRef}
        id={inputId}
        type="text"
        role="combobox"
        aria-expanded={open}
        aria-controls={listboxId}
        aria-autocomplete="list"
        aria-label={ariaLabel ?? 'Timezone'}
        autoComplete="off"
        spellCheck={false}
        value={query}
        placeholder={placeholder}
        onChange={(e) => {
          setQuery(e.target.value);
          setOpen(true);
          setHighlight(0);
        }}
        onFocus={() => setOpen(true)}
        onKeyDown={onKeyDown}
      />
      {open && filtered.length > 0 && (
        <ul
          ref={listRef}
          id={listboxId}
          role="listbox"
          className="absolute z-50 left-0 right-0 mt-1 max-h-[280px] overflow-y-auto rounded-card border-[1.5px] border-charcoal bg-paper shadow-lg"
        >
          {filtered.map((opt, idx) => {
            const isHighlight = idx === highlight;
            const isSelected = opt === value;
            return (
              <li
                key={opt}
                role="option"
                aria-selected={isSelected}
                onMouseDown={(e) => {
                  // Prevent input blur before click registers.
                  e.preventDefault();
                  commit(opt);
                }}
                onMouseEnter={() => setHighlight(idx)}
                className={cn(
                  'px-3 py-2 text-[13px] font-mono cursor-pointer flex items-center justify-between gap-3',
                  isHighlight ? 'bg-cream-warm text-charcoal' : 'text-charcoal-soft',
                )}
              >
                <span className="truncate">{opt}</span>
                {isSelected && (
                  <span aria-hidden="true" className="text-[10px] uppercase tracking-[0.12em]">
                    selected
                  </span>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {open && filtered.length === 0 && (
        <div
          className="absolute z-50 left-0 right-0 mt-1 rounded-card border-[1.5px] border-charcoal bg-paper px-3 py-2 text-[13px] font-mono text-charcoal-soft"
          role="status"
        >
          No timezone matches "{query}".
        </div>
      )}
    </div>
  );
}
