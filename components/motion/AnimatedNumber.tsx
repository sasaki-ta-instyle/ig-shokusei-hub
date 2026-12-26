'use client';
import { useEffect, useMemo, useRef, type CSSProperties } from 'react';
import { animate, motion, useInView, useMotionValue, useTransform } from 'motion/react';
import { useMotionTokens } from './MotionThemeProvider';

export type AnimatedNumberProps = {
  /** 目標値 */
  value: number;
  /** 開始値（既定 0） */
  from?: number;
  /** 小数桁。省略時は value の表記から推定（12.5 → 1 桁） */
  decimals?: number;
  prefix?: string;
  suffix?: string;
  /** 既定 'ja-JP'（桁区切りあり） */
  locale?: string;
  /** 既定 true = 画面に入ってから数え始める */
  startOnView?: boolean;
  className?: string;
  style?: CSSProperties;
};

function inferDecimals(value: number): number {
  const text = String(value);
  if (text.includes('e')) return 0;
  const dotIndex = text.indexOf('.');
  return dotIndex === -1 ? 0 : text.length - dotIndex - 1;
}

/**
 * count: from → value を ease-out で補間（liquid 0.9s / flat 0.7s）。
 * tween なので最終値は value ちょうどで止まる。tabular-nums で桁ぶれしない。
 * 読み上げ用に最終値を視覚的に隠したテキストで別に置く。
 */
export function AnimatedNumber({
  value,
  from = 0,
  decimals,
  prefix = '',
  suffix = '',
  locale = 'ja-JP',
  startOnView = true,
  className,
  style,
}: AnimatedNumberProps) {
  const tokens = useMotionTokens();
  const ref = useRef<HTMLSpanElement>(null);
  const isInView = useInView(ref, { once: true, amount: 0.5 });
  const shouldRun = startOnView ? isInView : true;

  const fractionDigits = decimals ?? inferDecimals(value);
  const formatter = useMemo(
    () =>
      new Intl.NumberFormat(locale, {
        minimumFractionDigits: fractionDigits,
        maximumFractionDigits: fractionDigits,
      }),
    [locale, fractionDigits],
  );

  const current = useMotionValue(from);
  const display = useTransform(current, (latest) => `${prefix}${formatter.format(latest)}${suffix}`);

  useEffect(() => {
    if (!shouldRun) return;
    if (tokens.reduced || tokens.durationCount === 0) {
      current.set(value);
      return;
    }
    const controls = animate(current, value, {
      duration: tokens.durationCount,
      ease: tokens.easeOut,
    });
    return () => controls.stop();
  }, [shouldRun, value, current, tokens.reduced, tokens.durationCount, tokens.easeOut]);

  return (
    <span
      ref={ref}
      className={className}
      style={{ fontVariantNumeric: 'tabular-nums', ...style }}
    >
      <motion.span aria-hidden="true">{display}</motion.span>
      <span style={visuallyHidden}>{`${prefix}${formatter.format(value)}${suffix}`}</span>
    </span>
  );
}

const visuallyHidden: CSSProperties = {
  position: 'absolute',
  width: 1,
  height: 1,
  padding: 0,
  margin: -1,
  overflow: 'hidden',
  clip: 'rect(0 0 0 0)',
  whiteSpace: 'nowrap',
  border: 0,
};
