'use client';
import type { CSSProperties, ReactNode } from 'react';
import type { UseInViewOptions, Variants } from 'motion/react';
import { useMotionTokens } from './MotionThemeProvider';
import { buildEnterVariants, motionComponent, type MotionTag } from './shared';

export type InViewProps = {
  children: ReactNode;
  as?: MotionTag;
  /** 既定 true = 1 回だけ。false にすると出入りのたびに再生 */
  once?: boolean;
  /** 要素の何割が見えたら発火するか（0〜1） */
  amount?: number;
  /** IntersectionObserver の rootMargin（例 '0px 0px -10% 0px'） */
  margin?: UseInViewOptions['margin'];
  /** hidden / visible を差し替えたいとき。省略時は enter と同じ */
  variants?: Variants;
  delay?: number;
  className?: string;
  style?: CSSProperties;
};

/** 画面に入ったら enter で出すラッパー */
export function InView({
  children,
  as = 'div',
  once = true,
  amount = 0.3,
  margin,
  variants,
  delay = 0,
  className,
  style,
}: InViewProps) {
  const tokens = useMotionTokens();
  const Component = motionComponent(as);
  return (
    <Component
      className={className}
      style={style}
      variants={variants ?? buildEnterVariants(tokens, delay)}
      initial="hidden"
      whileInView="visible"
      viewport={{ once, amount, margin }}
    >
      {children}
    </Component>
  );
}
