'use client';
import { useRef, type CSSProperties } from 'react';
import { motion, useInView } from 'motion/react';
import { useMotionTokens } from './MotionThemeProvider';

export type ShimmerProps = {
  /** 対象のテキスト（短い見出し・キーワード向け） */
  children: string;
  /** liquid のみ: true でハイライト帯を繰り返す（既定 false = 1 回） */
  loop?: boolean;
  /** 画面に入ってから再生（既定 true） */
  startOnView?: boolean;
  className?: string;
  style?: CSSProperties;
};

/**
 * shimmer（見せ場）
 * - liquid: 文字の上をガラスの白いハイライト帯が横切る（background-clip:text + 斜めグラデーション、2.4s）
 * - flat: accent 色の塗りが左から右へ払われる wipe（clip-path、1 回）
 * ※ 見せ場は 1 画面 1 か所まで。
 */
export function Shimmer({ children, loop = false, startOnView = true, className, style }: ShimmerProps) {
  const tokens = useMotionTokens();
  const ref = useRef<HTMLSpanElement>(null);
  const isInView = useInView(ref, { once: true, amount: 0.6 });
  const shouldRun = startOnView ? isInView : true;

  if (tokens.theme === 'flat') {
    return (
      <span ref={ref} className={className} style={{ position: 'relative', display: 'inline-block', ...style }}>
        {children}
        <motion.span
          aria-hidden="true"
          style={{
            position: 'absolute',
            inset: 0,
            color: 'var(--color-accent, #1a1a1a)',
            whiteSpace: 'inherit',
          }}
          initial={{ clipPath: tokens.reduced ? 'inset(0 0% 0 0)' : 'inset(0 100% 0 0)' }}
          animate={shouldRun ? { clipPath: 'inset(0 0% 0 0)' } : undefined}
          transition={{ duration: tokens.durationHero, ease: tokens.easeOut }}
        >
          {children}
        </motion.span>
      </span>
    );
  }

  const baseStyle: CSSProperties = {
    display: 'inline-block',
    color: 'transparent',
    backgroundImage:
      'linear-gradient(110deg, transparent 40%, var(--color-shimmer, rgba(255, 255, 255, 0.9)) 50%, transparent 60%), linear-gradient(var(--color-text, #1a1a1a), var(--color-text, #1a1a1a))',
    backgroundSize: '250% 100%, 100% 100%',
    backgroundRepeat: 'no-repeat',
    backgroundClip: 'text',
    WebkitBackgroundClip: 'text',
    ...style,
  };

  if (tokens.reduced) {
    return (
      <span ref={ref} className={className} style={{ ...style, display: 'inline-block' }}>
        {children}
      </span>
    );
  }

  return (
    <motion.span
      ref={ref}
      className={className}
      style={baseStyle}
      initial={{ backgroundPosition: '100% 0%, 0% 0%' }}
      animate={shouldRun ? { backgroundPosition: '0% 0%, 0% 0%' } : undefined}
      transition={{
        duration: tokens.durationShimmer,
        ease: tokens.easeInOut,
        repeat: loop ? Infinity : 0,
        repeatDelay: loop ? 1.2 : 0,
      }}
    >
      {children}
    </motion.span>
  );
}
