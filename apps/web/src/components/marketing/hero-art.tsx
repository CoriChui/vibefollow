// HeroArt — Saul Bass-style atomic composition for the projects hero section.
// SVG hex literals match the mid-century palette tokens.
// Animations use Tailwind motion-safe utilities defined globally in task 1.

export function HeroArt() {
  return (
    <div className="w-full h-full flex items-center justify-center">
      <style>{`
        @keyframes fly {
          0%   { transform: translate(180px, 90px) translateX(0px); }
          50%  { transform: translate(180px, 90px) translateX(18px) translateY(-6px); }
          100% { transform: translate(180px, 90px) translateX(0px); }
        }
        .bird-fly-anim {
          transform-origin: 20px 14px;
        }
        @media (prefers-reduced-motion: no-preference) {
          .bird-fly-anim {
            animation: fly 3.6s ease-in-out infinite;
          }
        }

        @keyframes orbit-cw {
          from { transform: translate(280px, 220px) rotate(0deg); }
          to   { transform: translate(280px, 220px) rotate(360deg); }
        }
        @keyframes orbit-ccw {
          from { transform: translate(280px, 220px) rotate(0deg); }
          to   { transform: translate(280px, 220px) rotate(-360deg); }
        }
        @media (prefers-reduced-motion: no-preference) {
          .orbit-grp-1 { animation: orbit-cw  12s linear infinite; }
          .orbit-grp-2 { animation: orbit-cw  18s linear infinite; }
          .orbit-grp-3 { animation: orbit-ccw 15s linear infinite; }
        }
        .orbit-grp-1,
        .orbit-grp-2,
        .orbit-grp-3 {
          transform: translate(280px, 220px);
        }
      `}</style>

      <svg viewBox="0 0 480 420" className="w-full h-auto" aria-hidden="true" focusable="false">
        {/* Cream paper-cut background panels */}
        <path d="M 0 80 Q 240 20 480 90 L 480 420 L 0 420 Z" fill="#EFE2C9" />
        <path d="M 0 180 Q 200 140 480 220 L 480 420 L 0 420 Z" fill="#E8D9BB" opacity="0.7" />

        {/* Big teal half-circle */}
        <circle cx="100" cy="320" r="140" fill="#4A7C7E" opacity="0.92" />

        {/* Mustard sun */}
        <circle cx="380" cy="80" r="44" fill="#D4A53A" />
        <g stroke="#D4A53A" strokeWidth="2.5" strokeLinecap="round">
          <line x1="380" y1="20" x2="380" y2="2" />
          <line x1="380" y1="158" x2="380" y2="140" />
          <line x1="320" y1="80" x2="302" y2="80" />
          <line x1="458" y1="80" x2="440" y2="80" />
          <line x1="338" y1="38" x2="324" y2="24" />
          <line x1="436" y1="124" x2="422" y2="110" />
          <line x1="338" y1="122" x2="324" y2="136" />
          <line x1="436" y1="36" x2="422" y2="50" />
        </g>

        {/* Atom — orbit ellipses, each in its own animating group */}
        {/* Static ellipse scaffolding in the base transform position */}
        <g transform="translate(280 220)">
          <ellipse cx="0" cy="0" rx="120" ry="42" stroke="#1F1A14" strokeWidth="2" fill="none" />
          <ellipse
            cx="0"
            cy="0"
            rx="120"
            ry="42"
            stroke="#1F1A14"
            strokeWidth="2"
            fill="none"
            transform="rotate(60)"
          />
          <ellipse
            cx="0"
            cy="0"
            rx="120"
            ry="42"
            stroke="#1F1A14"
            strokeWidth="2"
            fill="none"
            transform="rotate(120)"
          />
        </g>

        {/* Orbiting dots — each group animates around the atom center */}
        <g className="orbit-grp-1">
          <circle cx="120" cy="0" r="6" fill="#E8743C" />
        </g>
        <g className="orbit-grp-2">
          {/* dot on orbit-2 at rotate(60) */}
          <circle cx="60" cy="36" r="5" fill="#1F1A14" transform="rotate(60)" />
        </g>
        <g className="orbit-grp-3">
          {/* dot on orbit-3 at rotate(120) */}
          <circle cx="-60" cy="36" r="5" fill="#4A7C7E" transform="rotate(120)" />
        </g>

        {/* Nucleus */}
        <g transform="translate(280 220)">
          <circle cx="0" cy="0" r="14" fill="#E8743C" />
          <circle cx="-4" cy="-3" r="4" fill="#1F1A14" />
        </g>

        {/* Boomerang */}
        <path d="M 60 120 Q 100 80 160 100 Q 130 130 110 160 Q 110 140 60 120 Z" fill="#E8743C" />

        {/* Charley Harper bird — animated via CSS keyframes */}
        <g className="bird-fly-anim">
          <ellipse cx="20" cy="14" rx="22" ry="9" fill="#1F1A14" />
          <circle cx="40" cy="10" r="6" fill="#1F1A14" />
          <circle cx="42" cy="9" r="1.5" fill="#F5EBD8" />
          <path d="M 46 8 L 54 7 L 46 12 Z" fill="#D4A53A" />
          <path d="M 5 14 Q 10 6 22 8 Q 18 14 5 14 Z" fill="#E8743C" />
          <line x1="20" y1="22" x2="22" y2="32" stroke="#1F1A14" strokeWidth="1" />
          <line x1="14" y1="22" x2="16" y2="32" stroke="#1F1A14" strokeWidth="1" />
        </g>

        {/* Starburst small */}
        <g transform="translate(420 340)">
          <g stroke="#1F1A14" strokeWidth="1.5" strokeLinecap="round">
            <line x1="0" y1="-18" x2="0" y2="18" />
            <line x1="-18" y1="0" x2="18" y2="0" />
            <line x1="-13" y1="-13" x2="13" y2="13" />
            <line x1="-13" y1="13" x2="13" y2="-13" />
          </g>
          <circle cx="0" cy="0" r="3" fill="#E8743C" />
        </g>
      </svg>
    </div>
  );
}
