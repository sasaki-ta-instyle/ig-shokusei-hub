'use client';
import { Children, isValidElement, type CSSProperties, type ReactNode } from 'react';
import { useMotionTokens } from './MotionThemeProvider';
import { buildEnterVariants, motionComponent, type MotionTag } from './shared';

export type GroupProps = {
  children: ReactNode;
  /** 外側の要素（既定 div） */
  as?: MotionTag;
  /** 各子を包む要素（既定 div。ul の中なら 'li'） */
  itemAs?: MotionTag;
  /** 最初の子の遅延（秒） */
  delay?: number;
  when?: 'mount' | 'inView';
  className?: string;
  itemClassName?: string;
  style?: CSSProperties;
  itemStyle?: CSSProperties;
};

/**
 * group: 子要素を enter で順番に出す（index × stagger）。
 * 遅延は 12 個目で頭打ち、それ以降は同時に出る（長いリストで待たせない）。
 */
export function Group({
  children,
  as = 'div',
  itemAs = 'div',
  delay = 0,
  when = 'mount',
  className,
  itemClassName,
  style,
  itemStyle,
}: GroupProps) {
  const tokens = useMotionTokens();
  const Container = motionComponent(as);
  const Item = motionComponent(itemAs);
  const trigger =
    when === 'inView'
      ? { whileInView: 'visible', viewport: { once: true, amount: 0.2 } }
      : { animate: 'visible' };
  const items = Children.toArray(children);
  return (
    <Container className={className} style={style} initial="hidden" {...trigger}>
      {items.map((child, index) => {
        const cappedIndex = Math.min(index, tokens.staggerCap - 1);
        const key = isValidElement(child) && child.key != null ? child.key : index;
        return (
          <Item
            key={key}
            className={itemClassName}
            style={itemStyle}
            variants={buildEnterVariants(tokens, delay + cappedIndex * tokens.stagger)}
          >
            {child}
          </Item>
        );
      })}
    </Container>
  );
}
