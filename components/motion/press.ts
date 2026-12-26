import { durationPress, easeOut } from './tokens';

/**
 * press: 押下で scale(.97)、160ms ease-out。
 * motion 要素に展開して使う: <motion.button {...pressProps}>
 * ※ transition は要素全体に効くので、他のアニメと併用する場合は
 *    whileTap={pressProps.whileTap} と個別の transition を指定する。
 */
export const pressProps = {
  whileTap: { scale: 0.97 },
  transition: { duration: durationPress, ease: easeOut },
} as const;
