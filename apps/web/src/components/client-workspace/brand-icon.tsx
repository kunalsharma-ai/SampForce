'use client';

import type { OrgSocialPlatform } from '@dealflow/types';
import { cn } from '@dealflow/ui';
import { Globe, Link2, Mail } from 'lucide-react';
import { BRAND_MARKS } from '@/components/crm/brand-marks';
import { INSTAGRAM_GRADIENT } from '@/components/crm/social-icons';

const DARK = new Set(['#000000', '#181717']);

/** A social channel's round icon in its own colours (Connect with us). */
export function SocialMark({ platform, size = 'md', className }: { platform: OrgSocialPlatform; size?: 'sm' | 'md' | 'lg'; className?: string }) {
  const mark = platform in BRAND_MARKS ? BRAND_MARKS[platform as keyof typeof BRAND_MARKS] : null;
  const box = size === 'sm' ? 'size-8' : size === 'lg' ? 'size-12' : 'size-10';
  const glyph = size === 'sm' ? 'size-4' : size === 'lg' ? 'size-6' : 'size-5';
  const style: React.CSSProperties = platform === 'instagram' ? { backgroundImage: INSTAGRAM_GRADIENT } : mark ? { backgroundColor: mark.hex } : {};
  const Fallback = platform === 'email' ? Mail : platform === 'website' ? Globe : Link2;
  return (
    <span
      aria-hidden
      style={style}
      className={cn('inline-flex shrink-0 items-center justify-center rounded-full text-white shadow-sm ring-1', box, mark ? (DARK.has(mark.hex) ? 'ring-white/25' : 'ring-black/5') : 'bg-primary text-primary-foreground ring-primary/30', className)}
    >
      {mark ? (
        <svg viewBox="0 0 24 24" className={cn(glyph, 'fill-current')}>
          <path d={mark.path} />
        </svg>
      ) : (
        <Fallback className={glyph} />
      )}
    </span>
  );
}
