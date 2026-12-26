'use client';
import { createContext, useContext, useMemo, type ReactNode } from 'react';
import { MotionConfig } from 'motion/react';
import {
  motionTokens,
  reduceTokens,
  type MotionTheme,
  type MotionTokenSet,
} from './tokens';

type MotionThemeContextValue = { theme: MotionTheme; reduced: boolean; overrides?: Partial<MotionTokenSet> };

const MotionThemeContext = createContext<MotionThemeContextValue>({
  theme: 'liquid',
  reduced: false,
});

export type MotionThemeProviderProps = {
  /** 'liquid'（既定）| 'flat'。デザインシステムと揃える */
  theme?: MotionTheme;
  /** 既定 false = OS 設定に関係なく常に再生。アクセシビリティ要件のある案件だけ true（控えめモード） */
  reduced?: boolean;
  /** テーマの値を一部だけ差し替える（職制ハブで足したもの。CSS 側の --motion-* と同じ値にそろえる） */
  overrides?: Partial<MotionTokenSet>;
  children: ReactNode;
};

/**
 * ig-motion のテーマを配下に配る。DOM は増やさない。
 * layout.tsx で 1 回だけ包む想定。
 *
 * OS の「視差効果を減らす」（prefers-reduced-motion）は意図的に無視して常に再生する（workspace 方針）。
 * 見る人の Mac の設定でデモの動きが消えるのを防ぐため。motion 側にも reducedMotion="never" を渡す。
 * アクセシビリティ対応が要件の案件だけ `reduced` を true にして控えめにする（手動 opt-in）。
 */
export function MotionThemeProvider({ theme = 'liquid', reduced = false, overrides, children }: MotionThemeProviderProps) {
  const value = useMemo(() => ({ theme, reduced, overrides }), [theme, reduced, overrides]);
  return (
    <MotionConfig reducedMotion={reduced ? 'always' : 'never'}>
      <MotionThemeContext.Provider value={value}>{children}</MotionThemeContext.Provider>
    </MotionConfig>
  );
}

export function useMotionTheme(): MotionTheme {
  return useContext(MotionThemeContext).theme;
}

export type ResolvedMotionTokens = MotionTokenSet & {
  theme: MotionTheme;
  /** 控えめモード（Provider の reduced で手動指定。OS 設定は見ない） */
  reduced: boolean;
};

/**
 * 現在のテーマのトークンを返す。
 * 控えめモード時は y / scale / blur を 0、duration を 0.15s に畳む。
 */
export function useMotionTokens(): ResolvedMotionTokens {
  const { theme, reduced, overrides } = useContext(MotionThemeContext);
  return useMemo(() => {
    const base = { ...motionTokens[theme], ...overrides };
    return { ...(reduced ? reduceTokens(base) : base), theme, reduced };
  }, [theme, reduced, overrides]);
}
