/**
 * ig-motion tokens (React / motion 版)
 *
 * 値は ig-motion 共通仕様（CSS カスタムプロパティ版）と 1:1 対応。
 * motion は秒単位なので ms → s に換算している。
 *   --motion-dur-ui     180ms / 160ms  -> durationUi
 *   --motion-dur-enter  480ms / 380ms  -> durationEnter
 *   --motion-dur-hero   900ms / 720ms  -> durationHero
 *   --motion-dur-exit   260ms / 220ms  -> durationExit
 *   --motion-enter-y    24px  / 16px   -> enterY
 *   --motion-enter-blur 12px  / 0px    -> enterBlur
 *   --motion-enter-scale .94  / .98    -> enterScale
 *   --motion-stagger    80ms  / 60ms   -> stagger
 *   --motion-spring     bounce .3 (520ms) / ease-out (bounce 0) -> spring
 */
import type { Transition } from 'motion/react';

export type MotionTheme = 'liquid' | 'flat';

export type CubicBezier = [number, number, number, number];

/** 出入り（enter / exit）用。ease-in は使わない */
export const easeOut: CubicBezier = [0.23, 1, 0.32, 1];
/** 画面内の移動用 */
export const easeInOut: CubicBezier = [0.77, 0, 0.175, 1];
/** ドロワー / シート用 */
export const easeDrawer: CubicBezier = [0.32, 0.72, 0, 1];
/** 押下（press）: 160ms */
export const durationPress = 0.16;

export type MotionTokenSet = {
  durationUi: number;
  durationEnter: number;
  durationHero: number;
  durationExit: number;
  /** count（AnimatedNumber）の補間時間 */
  durationCount: number;
  /** border-trail 1 周 */
  durationTrail: number;
  /** liquid shimmer のハイライト帯 1 往路 */
  durationShimmer: number;
  enterY: number;
  enterBlur: number;
  enterScale: number;
  stagger: number;
  /** text（見せ場）の語ごとの stagger */
  textStagger: number;
  /** group の遅延を伸ばす最大個数（それ以降は同時） */
  staggerCap: number;
  easeOut: CubicBezier;
  easeInOut: CubicBezier;
  easeDrawer: CubicBezier;
  durationPress: number;
  spring: Transition;
};

export const motionTokens: Record<MotionTheme, MotionTokenSet> = {
  liquid: {
    durationUi: 0.18,
    durationEnter: 0.48,
    durationHero: 0.9,
    durationExit: 0.26,
    durationCount: 1.2,
    durationTrail: 4,
    durationShimmer: 2,
    enterY: 24,
    enterBlur: 12,
    enterScale: 0.94,
    stagger: 0.08,
    textStagger: 0.07,
    staggerCap: 12,
    easeOut,
    easeInOut,
    easeDrawer,
    durationPress,
    spring: { type: 'spring', duration: 0.52, bounce: 0.3 },
  },
  flat: {
    durationUi: 0.16,
    durationEnter: 0.38,
    durationHero: 0.72,
    durationExit: 0.22,
    durationCount: 1,
    durationTrail: 4,
    durationShimmer: 2,
    enterY: 16,
    enterBlur: 0,
    enterScale: 0.98,
    stagger: 0.06,
    textStagger: 0.05,
    staggerCap: 12,
    easeOut,
    easeInOut,
    easeDrawer,
    durationPress,
    spring: { type: 'tween', duration: 0.38, ease: easeOut },
  },
};

/** 控えめモード時の duration（opacity のみ残す） */
export const reducedDuration = 0.15;

/**
 * 控えめモード用にトークンを畳む。
 * translate / scale / blur を外し、duration を 150ms に揃える。
 */
export function reduceTokens(tokens: MotionTokenSet): MotionTokenSet {
  return {
    ...tokens,
    durationUi: reducedDuration,
    durationEnter: reducedDuration,
    durationHero: reducedDuration,
    durationExit: reducedDuration,
    durationCount: 0,
    enterY: 0,
    enterBlur: 0,
    enterScale: 1,
    stagger: 0,
    textStagger: 0,
    spring: { type: 'tween', duration: reducedDuration, ease: easeOut },
  };
}
