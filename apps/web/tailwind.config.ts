import type { Config } from 'tailwindcss';
import tailwindcssAnimate from 'tailwindcss-animate';

const config: Config = {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        orange: {
          DEFAULT: '#E8743C',
          deep: '#C95824',
        },
        teal: {
          DEFAULT: '#4A7C7E',
          deep: '#355E60',
        },
        cream: {
          DEFAULT: '#F5EBD8',
          warm: '#EFE2C9',
          deep: '#E8D9BB',
        },
        paper: '#FAF4E5',
        charcoal: {
          DEFAULT: '#1F1A14',
          soft: '#3A332B',
        },
        mustard: '#D4A53A',
        rust: '#B14F2B',
        line: 'rgb(31 26 20 / 0.14)',
        'line-strong': 'rgb(31 26 20 / 0.32)',
        // ── shadcn semantic tokens ──────────────────────────────────────
        // The shadcn primitives (Dialog, DropdownMenu, Popover, Tooltip,
        // Command, etc.) reference these by name (e.g. `bg-popover`,
        // `focus:bg-accent`, `text-destructive`). Without these mappings
        // every shadcn class produces no CSS rule, so popovers render
        // transparent and focus states are invisible. CSS variables are
        // already wired up in `src/styles/globals.css`; this section makes
        // them addressable as Tailwind utilities.
        background: 'hsl(var(--background))',
        foreground: 'hsl(var(--foreground))',
        border: 'hsl(var(--border))',
        input: 'hsl(var(--input))',
        ring: 'hsl(var(--ring))',
        primary: {
          DEFAULT: 'hsl(var(--primary))',
          foreground: 'hsl(var(--primary-foreground))',
        },
        secondary: {
          DEFAULT: 'hsl(var(--secondary))',
          foreground: 'hsl(var(--secondary-foreground))',
        },
        destructive: {
          DEFAULT: 'hsl(var(--destructive))',
          foreground: 'hsl(var(--destructive-foreground))',
        },
        muted: {
          DEFAULT: 'hsl(var(--muted))',
          foreground: 'hsl(var(--muted-foreground))',
        },
        accent: {
          DEFAULT: 'hsl(var(--accent))',
          foreground: 'hsl(var(--accent-foreground))',
        },
        popover: {
          DEFAULT: 'hsl(var(--popover))',
          foreground: 'hsl(var(--popover-foreground))',
        },
        card: {
          DEFAULT: 'hsl(var(--card))',
          foreground: 'hsl(var(--card-foreground))',
        },
      },
      fontFamily: {
        serif: ['Fraunces', 'Georgia', 'serif'],
        sans: ['"DM Sans"', 'system-ui', 'sans-serif'],
        mono: ['"DM Mono"', 'ui-monospace', 'monospace'],
      },
      borderWidth: {
        '1.5': '1.5px',
      },
      borderRadius: {
        pill: '9999px',
        card: '18px',
        'card-lg': '22px',
        chip: '14px',
      },
      spacing: {
        's-1': '4px',
        's-2': '8px',
        's-3': '12px',
        's-4': '16px',
        's-5': '24px',
        's-6': '32px',
        's-7': '48px',
        's-8': '64px',
        's-9': '96px',
      },
      boxShadow: {
        stamp: '4px 4px 0 #1F1A14',
        'stamp-orange': '4px 4px 0 #C95824',
      },
      keyframes: {
        orbit: {
          from: { transform: 'rotate(0deg)' },
          to: { transform: 'rotate(360deg)' },
        },
        'orbit-rev': {
          from: { transform: 'rotate(0deg)' },
          to: { transform: 'rotate(-360deg)' },
        },
        // NOTE: do NOT redefine `pulse` here. The Tailwind default
        // (opacity 1 → .5 → 1, 2s cubic-bezier) is what every skeleton
        // and pending indicator in the app uses. A previous override
        // used `transform: scale(1) → scale(1.06)` which looked fine
        // on tiny dots but visibly stretched skeleton bars (a 6%
        // grow on a 600px-wide bar = ~36px of horizontal motion
        // every 4s).
        drift: {
          '0%, 100%': { transform: 'translateY(0)' },
          '50%': { transform: 'translateY(-8px)' },
        },
        'starburst-pulse': {
          '0%, 100%': { transform: 'scale(0.85) rotate(0deg)', opacity: '0.5' },
          '50%': { transform: 'scale(1.1) rotate(45deg)', opacity: '1' },
        },
        'dot-fade': {
          '0%, 80%, 100%': { opacity: '0.25', transform: 'scale(0.85)' },
          '40%': { opacity: '1', transform: 'scale(1)' },
        },
        // Idle breathing for the voice mic — gentle scale + a halo ring
        // that swells then fades. Matches the spec's "subtle ambient
        // pulse (1.5s breathing)" so the mic feels alive without
        // distracting from text content elsewhere on the dashboard.
        'mic-breathe': {
          '0%, 100%': { transform: 'scale(1)' },
          '50%': { transform: 'scale(1.04)' },
        },
        'mic-halo': {
          '0%': { transform: 'scale(0.95)', opacity: '0.55' },
          '100%': { transform: 'scale(1.6)', opacity: '0' },
        },
        // Gentle breathing for an in-progress label — softer than the default
        // opacity pulse (which dips to .5 and reads as a blink). Stays in the
        // 0.65–1 band so the text never looks disabled.
        breathe: {
          '0%, 100%': { opacity: '0.65' },
          '50%': { opacity: '1' },
        },
        // Quick "tick" when a live counter increments (e.g. n-of-3 ready):
        // a brief fade-through + tiny scale so progress registers without
        // jumping the layout.
        'count-tick': {
          '0%': { opacity: '0.4', transform: 'scale(0.9)' },
          '60%': { opacity: '1', transform: 'scale(1.08)' },
          '100%': { opacity: '1', transform: 'scale(1)' },
        },
      },
      animation: {
        orbit: 'orbit 4s linear infinite',
        'orbit-rev': 'orbit-rev 3s linear infinite',
        'orbit-slow': 'orbit 5s linear infinite',
        // (no custom `pulse` entry — Tailwind's default opacity-based
        // pulse is what we want; see the keyframes comment above)
        drift: 'drift 6s ease-in-out infinite',
        'starburst-pulse': 'starburst-pulse 1.6s ease-in-out infinite',
        'dot-fade': 'dot-fade 1.4s ease-in-out infinite',
        'mic-breathe': 'mic-breathe 1.5s ease-in-out infinite',
        'mic-halo': 'mic-halo 1.8s ease-out infinite',
        breathe: 'breathe 2s ease-in-out infinite',
        'count-tick': 'count-tick 0.35s ease-out',
      },
    },
  },
  plugins: [tailwindcssAnimate],
};

export default config;
