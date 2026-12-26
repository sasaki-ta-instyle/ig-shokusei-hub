'use client';
import type { CSSProperties, ReactNode } from 'react';
import { useMotionTokens } from './MotionThemeProvider';
import { buildEnterVariants, motionComponent, type MotionTag } from './shared';

export type EnterProps = {
  children: ReactNode;
  as?: MotionTag;
  /** 秒 */
  delay?: number;
  /** 'mount'（既定）= マウント時 / 'inView' = 画面に入ったとき 1 回 */
  when?: 'mount' | 'inView';
  className?: string;
  style?: CSSProperties;
  id?: string;
};

/**
 * enter: opacity 0→1 / translateY / blur / scale をテーマ値で入場させる。
 * liquid = 12px + blur 8px + scale .97 / flat = 8px のみ。
 */
export function Enter({
  children,
  as = 'div',
  delay = 0,
  when = 'mount',
  className,
  style,
  id,
}: EnterProps) {
  const tokens = useMotionTokens();
  const Component = motionComponent(as);
  const variants = buildEnterVariants(tokens, delay);
  const trigger =
    when === 'inView'
      ? { whileInView: 'visible', viewport: { once: true, amount: 0.3 } }
      : { animate: 'visible' };
  return (
    <Component
      id={id}
      className={className}
      style={style}
      variants={variants}
      initial="hidden"
      {...trigger}
    >
      {children}
    </Component>
  );
}
