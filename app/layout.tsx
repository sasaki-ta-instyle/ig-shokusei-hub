import type { Metadata } from "next";
import "./globals.css";
import { Sidebar } from "@/components/shell/Sidebar";
import { getActor } from "@/lib/session";
import { getAuthMode } from "@/lib/auth-mode";
import { MotionThemeProvider } from "@/components/motion/MotionThemeProvider";

// 本番（ConoHa）は basePath 込みの絶対 URL。Vercel プレビューでは VERCEL_URL を基準にする。
const PROD_SITE_URL = "https://app.instyle.group/ig-shokusei-hub";
const SITE_URL =
  process.env.VERCEL === "1" && process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : PROD_SITE_URL;
// 職制ハブの印（public/brand/）。ログイン前の画面や Slack・Notion のリンクプレビューからも取れるよう middleware の matcher で保護から外している。
const BRAND = `${SITE_URL}/brand`;
const TITLE = "職制ハブ | INSTYLE GROUP";
// フラットの既定より少し強め（リキッドの距離・時間から、ぼかしだけ抜いた値）
const MOTION_OVERRIDES = { durationEnter: 0.48, enterY: 24, enterScale: 0.94, stagger: 0.08 } as const;
const DESCRIPTION = "職制ごとのプロジェクト・タスク・やったことログから、業務台帳と職制 PL までをつなぐ社内アプリ";

// 全ページがログイン（cookie）に依存するので静的生成しない。CI の build に AUTH_MODE が無くても通るようにする意味もある。
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  robots: { index: false, follow: false, nocache: true },
  metadataBase: new URL(SITE_URL),
  title: TITLE,
  description: DESCRIPTION,
  icons: { icon: `${BRAND}/icon.png`, apple: `${BRAND}/apple-icon.png` },
  openGraph: {
    type: "website",
    siteName: "INSTYLE GROUP",
    locale: "ja_JP",
    url: PROD_SITE_URL,
    title: TITLE,
    description: DESCRIPTION,
    images: [{ url: `${BRAND}/ogp.png`, width: 1200, height: 630 }],
  },
  twitter: {
    card: "summary_large_image",
    title: TITLE,
    description: DESCRIPTION,
    images: [`${BRAND}/ogp.png`],
  },
};

export default async function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  const authMode = getAuthMode();
  // 未ログイン（password モードの /login）ではサイドバーを出さない
  const actor = await getActor();
  return (
    <html lang="ja">
      <head>
        <link rel="preconnect" href="https://cdn.jsdelivr.net" crossOrigin="" />
        <link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/gen-interface-jp@0.5.0/all.css" />
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="" />
        {/* eslint-disable-next-line @next/next/no-page-custom-font -- App Router のルートレイアウトなので全ページに効く */}
        <link
          href="https://fonts.googleapis.com/css2?family=JetBrains+Mono:wght@400;500&display=swap"
          rel="stylesheet"
        />
      </head>
      <body>
        {/* 動き（ig-motion）はフラットを少し強めた値で（globals.css の --motion-* と同じ）。OS の「視差効果を減らす」に関係なく常に再生する */}
        <MotionThemeProvider theme="flat" overrides={MOTION_OVERRIDES}>
        {actor ? (
          <div className="app-shell">
            <Sidebar actor={actor} authMode={authMode} />
            <main className="app-main">{children}</main>
          </div>
        ) : (
          <main>{children}</main>
        )}
        </MotionThemeProvider>
      </body>
    </html>
  );
}
