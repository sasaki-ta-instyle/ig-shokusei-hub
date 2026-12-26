'use client';
import type { CSSProperties, ReactNode } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { useMotionTokens } from './MotionThemeProvider';

export type TransitionPanelProps = {
  /** 表示中パネルの識別子。変わると切り替えアニメが走る */
  activeKey: string | number;
  /** 表示中パネルの中身 */
  children: ReactNode;
  /**
   * 'popLayout'（既定）= 旧パネルのフェードアウトと新パネルの入場を重ねる
   * 'wait' = 旧が消えてから新を出す（中身の高さが大きく違うとき）
   */
  mode?: 'popLayout' | 'wait';
  /** 初回表示でもアニメするか（既定 false） */
  animateOnMount?: boolean;
  className?: string;
  style?: CSSProperties;
};

/**
 * panel: タブ / セグメント切替。
 * 旧 = opacity→0（exit 220/180ms）、新 = opacity 0→1 + blur(2px)→0 + y 4px→0（ui 180/160ms）。
 * 退場は入場より短い。高さはアニメしない。
 */
export function TransitionPanel({
  activeKey,
  children,
  mode = 'popLayout',
  animateOnMount = false,
  className,
  style,
}: TransitionPanelProps) {
  const tokens = useMotionTokens();
  const moveY = tokens.reduced ? 0 : 4;
  const blur = tokens.reduced ? 'none' : 'blur(2px)';
  return (
    <div className={className} style={{ position: 'relative', ...style }}>
      <AnimatePresence initial={animateOnMount} mode={mode}>
        <motion.div
          key={activeKey}
          initial={{ opacity: 0, y: moveY, filter: blur }}
          animate={{
            opacity: 1,
            y: 0,
            filter: tokens.reduced ? 'none' : 'blur(0px)',
            transition: { duration: tokens.durationUi, ease: tokens.easeOut },
          }}
          exit={{
            opacity: 0,
            // 退場は入場より短く（入場の 0.6 倍）
            transition: { duration: tokens.durationUi * 0.6, ease: tokens.easeOut },
          }}
        >
          {children}
        </motion.div>
      </AnimatePresence>
    </div>
  );
}
