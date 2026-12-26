'use client';
import { useEffect, useRef, useState } from 'react';
import { motion } from 'motion/react';
import { useMotionTokens } from './MotionThemeProvider';
import { useFinePointer } from './shared';

export type SpotlightProps = {
  /** 光の半径（px） */
  size?: number;
  className?: string;
};

/**
 * spotlight（見せ場・liquid のカード専用）
 * カードの子として置く。ポインタ位置に淡い radial-gradient の光（--x / --y）。
 * - 親は position: relative; overflow: hidden; border-radius を持つこと
 * - (hover:hover) and (pointer:fine) の環境だけ。flat / 控えめモードでは何も描かない
 * ※ 見せ場は 1 画面 1 か所まで。
 */
export function Spotlight({ size = 320, className }: SpotlightProps) {
  const tokens = useMotionTokens();
  const isFinePointer = useFinePointer();
  const layerRef = useRef<HTMLDivElement>(null);
  const [isHovered, setIsHovered] = useState(false);
  const isEnabled = tokens.theme === 'liquid' && !tokens.reduced && isFinePointer;

  useEffect(() => {
    if (!isEnabled) return;
    const layer = layerRef.current;
    const parent = layer?.parentElement;
    if (!layer || !parent) return;
    let frame = 0;
    const abortController = new AbortController();
    const signal = abortController.signal;
    parent.addEventListener(
      'pointermove',
      (event: PointerEvent) => {
        cancelAnimationFrame(frame);
        frame = requestAnimationFrame(() => {
          const rect = parent.getBoundingClientRect();
          layer.style.setProperty('--x', `${event.clientX - rect.left}px`);
          layer.style.setProperty('--y', `${event.clientY - rect.top}px`);
        });
      },
      { signal },
    );
    parent.addEventListener('pointerenter', () => setIsHovered(true), { signal });
    parent.addEventListener('pointerleave', () => setIsHovered(false), { signal });
    return () => {
      cancelAnimationFrame(frame);
      abortController.abort();
    };
  }, [isEnabled]);

  if (!isEnabled) return null;

  return (
    <motion.div
      ref={layerRef}
      aria-hidden="true"
      className={className}
      style={{
        position: 'absolute',
        inset: 0,
        pointerEvents: 'none',
        borderRadius: 'inherit',
        background: `radial-gradient(${size}px circle at var(--x, 50%) var(--y, 50%), var(--color-spotlight, rgba(255, 255, 255, 0.35)), transparent 70%)`,
      }}
      initial={{ opacity: 0 }}
      animate={{ opacity: isHovered ? 1 : 0 }}
      transition={{ duration: tokens.durationUi, ease: tokens.easeOut }}
    />
  );
}
