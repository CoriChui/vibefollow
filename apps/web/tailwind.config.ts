import type { Config } from 'tailwindcss';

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
        pulse: {
          '0%, 100%': { transform: 'scale(1)' },
          '50%': { transform: 'scale(1.06)' },
        },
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
      },
      animation: {
        orbit: 'orbit 4s linear infinite',
        'orbit-rev': 'orbit-rev 3s linear infinite',
        'orbit-slow': 'orbit 5s linear infinite',
        pulse: 'pulse 4s ease-in-out infinite',
        drift: 'drift 6s ease-in-out infinite',
        'starburst-pulse': 'starburst-pulse 1.6s ease-in-out infinite',
        'dot-fade': 'dot-fade 1.4s ease-in-out infinite',
      },
    },
  },
  plugins: [],
};

export default config;
