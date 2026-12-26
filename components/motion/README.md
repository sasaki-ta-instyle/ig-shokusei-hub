# ig-motion（React / Next.js 版）

instyle.group のリキッド / フラット両デザインシステム用のモーション部品です。
`motion`（旧 framer-motion）の上に作ってあり、`components/motion/` にコピーして使います。
既定は控えめに動き、見せ場だけ派手にします。

## 入れ方

```bash
pnpm add motion
pnpm add budoux   # 任意。TextReveal で日本語を文節で割るとき
```

1. このフォルダ（`react/`）を丸ごと `components/motion/` にコピーする
2. `app/layout.tsx` を `MotionThemeProvider` で包む（OS の「視差効果を減らす」は無視して常に再生。アクセシビリティ要件のある案件だけ `reduced` を付けて控えめにする）

```tsx
import { MotionThemeProvider } from '@/components/motion';

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="ja">
      <body>
        <MotionThemeProvider theme="liquid">{children}</MotionThemeProvider>
      </body>
    </html>
  );
}
```

`theme` はデザインシステムに合わせて `'liquid'` か `'flat'` にします。

| | liquid | flat |
|---|---|---|
| 入場 | 12px 上へ + blur 8px + scale .97 / 320ms | 8px 上へ / 260ms |
| 順番に出す間隔 | 60ms | 40ms |
| ダイアログ | spring（bounce .2） | ease-out |

## 基本（どこで使ってもよい）

```tsx
'use client';
import { motion } from 'motion/react';
import {
  Enter, Group, InView, AnimatedNumber, TransitionPanel,
  Dialog, DialogTitle, DialogDescription, DialogClose, pressProps,
} from '@/components/motion';

<Enter className="card">…</Enter>                       {/* マウント時に入場 */}
<Enter when="inView">…</Enter>                          {/* 画面に入ったら入場 */}

<Group as="ul" itemAs="li" when="inView">               {/* 子を順番に。12 個目以降は同時 */}
  {items.map((item) => <Card key={item.id} {...item} />)}
</Group>

<InView once amount={0.3}>…</InView>                    {/* 画面に入ったら 1 回 */}

<AnimatedNumber value={1234567} prefix="¥" />           {/* ¥1,234,567 で止まる */}
<AnimatedNumber value={98.6} suffix="%" />              {/* 小数桁は値から推定 */}

<TransitionPanel activeKey={tab}>{panels[tab]}</TransitionPanel>

<motion.button {...pressProps}>保存</motion.button>      {/* 押すと scale .97 */}

<Dialog open={open} onOpenChange={setOpen}>
  <DialogTitle>確認</DialogTitle>
  <DialogDescription>この操作は取り消せません。</DialogDescription>
  <DialogClose>閉じる</DialogClose>
</Dialog>
```

- `Dialog` はブラウザ標準の `<dialog>` を使うので、フォーカスの閉じ込め・Esc で閉じる・閉じた後のフォーカス復帰はそのまま効きます
- パネルの色は `--color-surface` / `--color-text` / `--color-overlay` / `--radius-lg` を読みます（未定義なら白 / 黒系の既定値）

## 見せ場（1 画面に 1 か所まで）

見せ場の部品は **1 画面に 1 か所** だけ使います。並べると全部がうるさくなり、どれも目立たなくなります。

```tsx
import { TextReveal, Shimmer, Spotlight, BorderTrail } from '@/components/motion';

{/* 見出しを文節ごとに出す */}
<TextReveal as="h1" text={heading} segments={headingSegments} />

{/* liquid = 白いハイライトが横切る / flat = accent 色で塗り替え */}
<Shimmer>INSTYLE GROUP</Shimmer>

{/* liquid のカード専用。親に position:relative; overflow:hidden */}
<div className="card" style={{ position: 'relative', overflow: 'hidden' }}>
  <Spotlight />
  …
</div>

{/* CTA 1 つだけ。親に position:relative と border-radius */}
<motion.button className="cta" {...pressProps}>
  <BorderTrail />
  お問い合わせ
</motion.button>
```

### TextReveal の日本語分割

1 文字ずつには割りません。分割の優先順は `segments` → `parser` → ゼロ幅スペース → 句読点と空白です。

**おすすめ: Server Component で分割して `segments` で渡す**（budoux がブラウザに載らない）

```tsx
// app/page.tsx（Server Component）
import { loadDefaultJapaneseParser } from 'budoux';
import { Hero } from './Hero'; // 'use client' の中で <TextReveal segments={…} />

export default function Page() {
  const heading = 'クリエイティブを起点に、事業と組織の変化を設計する';
  return <Hero heading={heading} segments={loadDefaultJapaneseParser().parse(heading)} />;
}
```

クライアントで分割したいときは `parser={loadDefaultJapaneseParser()}` を渡せます。ただし budoux の辞書がブラウザに載って、ページが約 160kB 重くなります。ビルド時に `Can't resolve 'canvas'` という警告も出ます（害はありません）。

## 共通のルール

- 動かすのは transform / opacity / filter / clip-path だけです（liquid の Shimmer だけは仕様どおり background-position を使います）
- ease-in は使いません。退場は入場より短くします
- hover の動き（Spotlight）は、マウス操作の環境（`(hover:hover) and (pointer:fine)`）だけで動きます
- OS の「視差効果を減らす」がオンなら、移動・拡大・ぼかしを外して opacity だけを 150ms で変えます。Spotlight と BorderTrail は描画しません
- トークンを直接使うときは `useMotionTokens()`（テーマと控えめモードを反映した値）か `motionTokens.liquid` / `motionTokens.flat`
