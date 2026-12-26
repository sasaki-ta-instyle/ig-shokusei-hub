'use client';
import { useMemo, type CSSProperties } from 'react';
import type { Variants } from 'motion/react';
import { useMotionTokens } from './MotionThemeProvider';
import { motionComponent, type MotionTag } from './shared';

/** budoux の Parser と同じ形（budoux を直接依存にしないための最小インターフェース） */
export type TextSegmentParser = { parse: (text: string) => string[] };

export type TextRevealProps = {
  /** 見出しの全文（aria-label にもそのまま入る） */
  text: string;
  /** 既定 h2 */
  as?: MotionTag;
  /** 分割済みの語（最優先） */
  segments?: string[];
  /** budoux の loadDefaultJapaneseParser() の戻り値など */
  parser?: TextSegmentParser;
  delay?: number;
  when?: 'mount' | 'inView';
  className?: string;
  style?: CSSProperties;
};

/**
 * 分割の優先順: segments → parser.parse → ゼロ幅スペース(U+200B) → 句読点 / 空白。
 * 日本語を 1 文字ずつ割ることはしない。
 */
export function splitText(text: string, parser?: TextSegmentParser): string[] {
  if (parser) return parser.parse(text).filter((segment) => segment.length > 0);
  if (text.includes('\u200B')) return text.split('\u200B').filter((segment) => segment.length > 0);
  return text.split(/(?<=[、。，．・！？!?,.:：；;）」』】])|(?=\s)|(?<=\s)/u).filter((segment) => segment.length > 0);
}

/**
 * text（見せ場）: 見出しを語 / 文節単位で順に出す。
 * liquid = 語ごとに y 12px + blur 8px、stagger 50ms / flat = y 8px、stagger 35ms。
 * ※ 見せ場は 1 画面 1 か所まで。
 */
export function TextReveal({
  text,
  as = 'h2',
  segments,
  parser,
  delay = 0,
  when = 'mount',
  className,
  style,
}: TextRevealProps) {
  const tokens = useMotionTokens();
  const Component = motionComponent(as);
  const words = useMemo(() => segments ?? splitText(text, parser), [segments, text, parser]);

  const containerVariants: Variants = {
    hidden: {},
    visible: { transition: { staggerChildren: tokens.textStagger, delayChildren: delay } },
  };
  const wordVariants: Variants = {
    hidden: {
      opacity: 0,
      y: tokens.enterY,
      filter: tokens.enterBlur > 0 ? `blur(${tokens.enterBlur}px)` : 'none',
    },
    visible: {
      opacity: 1,
      y: 0,
      filter: tokens.enterBlur > 0 ? 'blur(0px)' : 'none',
      transition: { duration: tokens.durationEnter, ease: tokens.easeOut },
    },
  };
  const trigger =
    when === 'inView'
      ? { whileInView: 'visible', viewport: { once: true, amount: 0.5 } }
      : { animate: 'visible' };
  const WordSpan = motionComponent('span');

  return (
    <Component
      aria-label={text}
      className={className}
      style={{ wordBreak: 'keep-all', overflowWrap: 'anywhere', ...style }}
      variants={containerVariants}
      initial="hidden"
      {...trigger}
    >
      {words.map((word, index) =>
        /^\s+$/u.test(word) ? (
          <span key={index} aria-hidden="true">
            {word}
          </span>
        ) : (
          <WordSpan
            key={index}
            aria-hidden="true"
            variants={wordVariants}
            style={{ display: 'inline-block', whiteSpace: 'pre' }}
          >
            {word}
          </WordSpan>
        ),
      )}
    </Component>
  );
}
