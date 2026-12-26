/**
 * ig-motion (React / motion 版)
 * 基本: Enter / Group / InView / AnimatedNumber / TransitionPanel / Dialog / pressProps
 * 見せ場（1 画面 1 か所まで）: TextReveal / Shimmer / Spotlight / BorderTrail
 */
export * from './tokens';
export { MotionThemeProvider, useMotionTheme, useMotionTokens } from './MotionThemeProvider';
export type { MotionThemeProviderProps, ResolvedMotionTokens } from './MotionThemeProvider';
export { buildEnterVariants, useFinePointer } from './shared';
export type { MotionTag } from './shared';
export { Enter } from './Enter';
export type { EnterProps } from './Enter';
export { Group } from './Group';
export type { GroupProps } from './Group';
export { InView } from './InView';
export type { InViewProps } from './InView';
export { AnimatedNumber } from './AnimatedNumber';
export type { AnimatedNumberProps } from './AnimatedNumber';
export { TransitionPanel } from './TransitionPanel';
export type { TransitionPanelProps } from './TransitionPanel';
export { Dialog, DialogTitle, DialogDescription, DialogClose } from './Dialog';
export type { DialogProps } from './Dialog';
export { TextReveal, splitText } from './TextReveal';
export type { TextRevealProps, TextSegmentParser } from './TextReveal';
export { Shimmer } from './Shimmer';
export type { ShimmerProps } from './Shimmer';
export { Spotlight } from './Spotlight';
export type { SpotlightProps } from './Spotlight';
export { BorderTrail } from './BorderTrail';
export type { BorderTrailProps } from './BorderTrail';
export { pressProps } from './press';
