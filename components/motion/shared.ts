'use client';
import { useEffect, useState } from 'react';
import { motion, type Variants } from 'motion/react';
import type { ResolvedMotionTokens } from './MotionThemeProvider';

/** motion.<tag> で使える要素（必要になったら 1 行追加する） */
export type MotionTag =
  | 'div'
  | 'span'
  | 'section'
  | 'article'
  | 'header'
  | 'footer'
  | 'main'
  | 'figure'
  | 'ul'
  | 'ol'
  | 'li'
  | 'p'
  | 'h1'
  | 'h2'
  | 'h3'
  | 'h4';

/**
 * motion.<tag> を取り出す。motion のプロキシはタグごとにキャッシュするので
 * render 内で呼んでも毎回別コンポーネントにはならない。
 */
export function motionComponent(tag: MotionTag) {
  return motion[tag] as unknown as typeof motion.div;
}

/** enter（基本の入場）variants。hidden -> visible */
export function buildEnterVariants(
  tokens: ResolvedMotionTokens,
  delay = 0,
): Variants {
  const hiddenFilter = tokens.enterBlur > 0 ? `blur(${tokens.enterBlur}px)` : 'none';
  return {
    hidden: {
      opacity: 0,
      y: tokens.enterY,
      scale: tokens.enterScale,
      filter: hiddenFilter,
    },
    visible: {
      opacity: 1,
      y: 0,
      scale: 1,
      filter: tokens.enterBlur > 0 ? 'blur(0px)' : 'none',
      transition: {
        duration: tokens.durationEnter,
        ease: tokens.easeOut,
        delay,
      },
    },
  };
}

/** hover アニメは (hover:hover) and (pointer:fine) の環境だけ。SSR では false */
export function useFinePointer(): boolean {
  const [isFinePointer, setIsFinePointer] = useState(false);
  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const query = window.matchMedia('(hover: hover) and (pointer: fine)');
    const update = () => setIsFinePointer(query.matches);
    update();
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, []);
  return isFinePointer;
}
