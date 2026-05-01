import * as React from 'react';
import { cn } from '@/lib/utils';
import { Card } from './card';

export interface ToneCardProps extends React.HTMLAttributes<HTMLDivElement> {
  confidence: number;
  headline: React.ReactNode;
  meterValue: number;
  explanation: string;
}

const ToneCard = React.forwardRef<HTMLDivElement, ToneCardProps>(
  ({ className, confidence, headline, meterValue, explanation, ...props }, ref) => {
    const totalBars = 7;
    return (
      <Card ref={ref} variant="dark" className={cn('p-5 px-6', className)} {...props}>
        {/* Label */}
        <div className="font-mono text-[10px] uppercase tracking-[0.22em] text-mustard mb-3 relative z-10">
          Tone classification · Confidence {confidence.toFixed(2)}
        </div>

        {/* Headline */}
        <div className="font-serif font-black text-[36px] leading-none mb-3 relative z-10 [font-variation-settings:'opsz'_144,'SOFT'_0] [&_em]:italic [&_em]:text-orange [&_em]:[font-variation-settings:'opsz'_144,'SOFT'_100]">
          {headline}
        </div>

        {/* Tone meter — 7 segments */}
        <div className="flex gap-1 mb-4 relative z-10">
          {Array.from({ length: totalBars }, (_, i) => (
            <div
              key={i}
              className={cn(
                'flex-1 h-1.5 rounded-sm',
                i < meterValue ? 'bg-orange' : 'bg-cream/[0.18]',
              )}
            />
          ))}
        </div>

        {/* Explanation */}
        <div className="text-[13px] leading-[1.6] text-cream/85 relative z-10">{explanation}</div>
      </Card>
    );
  },
);
ToneCard.displayName = 'ToneCard';

export { ToneCard };
