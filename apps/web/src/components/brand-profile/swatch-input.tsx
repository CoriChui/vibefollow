/**
 * SwatchInput — a controlled hex-color input with a live color preview square.
 *
 * Renders a 24×24 colored square beside an editable text field. The input
 * validates /^#[0-9A-Fa-f]{6}$/ and sets aria-invalid when the value is not valid.
 */

const HEX_RE = /^#[0-9A-Fa-f]{6}$/;

export interface SwatchInputProps {
  label: string;
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
}

export function SwatchInput({ label, value, onChange, disabled = false }: SwatchInputProps) {
  const isValid = HEX_RE.test(value);
  const swatchColor = isValid ? value : '#cccccc';

  return (
    <div className="flex flex-col gap-1">
      <label
        htmlFor={`swatch-${label}`}
        className="text-[11px] font-mono uppercase tracking-[0.1em] text-charcoal-soft"
      >
        {label}
      </label>
      <div className="flex items-center gap-2">
        {/* Color preview square */}
        <span
          className="flex-none rounded-sm border border-charcoal/30"
          style={{ width: 24, height: 24, backgroundColor: swatchColor }}
          aria-hidden="true"
        />
        <input
          id={`swatch-${label}`}
          type="text"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          disabled={disabled}
          aria-label={label}
          aria-invalid={!isValid}
          pattern="^#[0-9A-Fa-f]{6}$"
          className={[
            'h-8 w-28 rounded-card border-[1.5px] px-2 font-mono text-[13px] bg-paper text-charcoal',
            'focus:outline-none focus:ring-2 focus:ring-teal/40',
            !isValid ? 'border-rust text-rust' : 'border-charcoal',
            disabled ? 'opacity-50 cursor-not-allowed' : '',
          ]
            .filter(Boolean)
            .join(' ')}
        />
      </div>
      {!isValid && (
        <p className="text-[11px] text-rust font-mono">Must be a 6-digit hex (#RRGGBB)</p>
      )}
    </div>
  );
}
