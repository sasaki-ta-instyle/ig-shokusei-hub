'use client';
import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { motion } from 'motion/react';
import { useMotionTokens } from './MotionThemeProvider';

export type BorderTrailProps = {
  /** 枠の太さ（既定 liquid 1.5px / flat 1px） */
  width?: number;
  className?: string;
};

/**
 * border-trail（見せ場・CTA 1 か所）
 * 枠に沿って光点が回る。CTA の子として置く（親は position: relative + border-radius）。
 * conic-gradient の正方形を transform: rotate で回し、mask で枠の幅だけ見せる。6s linear 無限。
 * liquid = 白い光 / flat = accent 色の細線。控えめモード（reduced）では描かない。
 * ※ 見せ場は 1 画面 1 か所まで。
 */
export function BorderTrail({ width, className }: BorderTrailProps) {
  const tokens = useMotionTokens();
  const ringRef = useRef<HTMLDivElement>(null);
  const [diagonal, setDiagonal] = useState(0);
  const borderWidth = width ?? (tokens.theme === 'liquid' ? 1.5 : 1);

  useEffect(() => {
    const ring = ringRef.current;
    if (!ring || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(([entry]) => {
      const { width: boxWidth, height: boxHeight } = entry.contentRect;
      setDiagonal(Math.ceil(Math.hypot(boxWidth, boxHeight)) + 4);
    });
    observer.observe(ring);
    return () => observer.disconnect();
  }, []);

  if (tokens.reduced) return null;

  const lightColor =
    tokens.theme === 'liquid'
      ? 'var(--color-trail, rgba(255, 255, 255, 0.95))'
      : 'var(--color-accent, #C4C1B0)';

  const ringStyle: CSSProperties = {
    position: 'absolute',
    inset: 0,
    borderRadius: 'inherit',
    padding: borderWidth,
    pointerEvents: 'none',
    overflow: 'hidden',
    WebkitMask: 'linear-gradient(#000 0 0) content-box, linear-gradient(#000 0 0)',
    WebkitMaskComposite: 'xor',
    mask: 'linear-gradient(#000 0 0) content-box, linear-gradient(#000 0 0)',
    maskComposite: 'exclude',
  };

  return (
    <div ref={ringRef} aria-hidden="true" className={className} style={ringStyle}>
      {diagonal > 0 && (
        <motion.div
          style={{
            position: 'absolute',
            left: '50%',
            top: '50%',
            width: diagonal,
            height: diagonal,
            marginLeft: -diagonal / 2,
            marginTop: -diagonal / 2,
            background: `conic-gradient(from 0deg, transparent 0deg, transparent 250deg, ${lightColor} 340deg, transparent 360deg)`,
          }}
          animate={{ rotate: 360 }}
          transition={{ duration: tokens.durationTrail, ease: 'linear', repeat: Infinity }}
        />
      )}
    </div>
  );
}
