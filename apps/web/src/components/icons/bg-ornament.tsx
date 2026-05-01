import * as React from 'react';

/** Concentric-circle background ornament. Renders in the top-right corner of the wizard card. */
export function BgOrnament({ className }: { className?: string }) {
  return (
    <svg
      aria-hidden="true"
      className={className}
      style={{
        position: 'absolute',
        top: '-30px',
        right: '-30px',
        width: 240,
        height: 240,
        opacity: 0.13,
        pointerEvents: 'none',
      }}
      viewBox="0 0 200 200"
    >
      <g stroke="#E8743C" strokeWidth="1" fill="none">
        <circle cx="100" cy="100" r="20" />
        <circle cx="100" cy="100" r="40" />
        <circle cx="100" cy="100" r="60" />
        <circle cx="100" cy="100" r="80" />
        <line x1="100" y1="0" x2="100" y2="200" />
        <line x1="0" y1="100" x2="200" y2="100" />
        <line x1="20" y1="20" x2="180" y2="180" />
        <line x1="180" y1="20" x2="20" y2="180" />
      </g>
    </svg>
  );
}
