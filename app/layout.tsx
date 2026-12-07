import type { Metadata } from "next";
import "./globals.css";
import { Sidebar } from "@/components/shell/Sidebar";
import { getActor } from "@/lib/session";
import { getAuthMode } from "@/lib/auth-mode";

// 本番（ConoHa）は basePath 込みの絶対 URL。Vercel プレビューでは VERCEL_URL を基準にする。
const PROD_SITE_URL = "https://app.instyle.group/ig-shokusei-hub";
const SITE_URL =
  process.env.VERCEL === "1" && process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : PROD_SITE_URL;
const ASSETS = "https://app.instyle.group/_shared/static";
const TITLE = "職制ハブ | INSTYLE GROUP";
const DESCRIPTION = "職制ごとのプロジェクト・タスク・やったことログから、業務台帳と職制 PL までをつなぐ社内アプリ";

// 全ページがログイン（cookie）に依存するので静的生成しない。CI の build に AUTH_MODE が無くても通るようにする意味もある。
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  robots: { index: false, follow: false, nocache: true },
  metadataBase: new URL(SITE_URL),
  title: TITLE,
  description: DESCRIPTION,
  icons: { icon: `${ASSETS}/favicon.png`, apple: `${ASSETS}/favicon.png` },
  openGraph: {
    type: "website",
    siteName: "INSTYLE GROUP",
    locale: "ja_JP",
    url: PROD_SITE_URL,
    title: TITLE,
    description: DESCRIPTION,
    images: [{ url: `${ASSETS}/ogp.jpg`, width: 1200, height: 630 }],
  },
  twitter: {
    card: "summary_large_image",
    title: TITLE,
    description: DESCRIPTION,
    images: [`${ASSETS}/ogp.jpg`],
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
        {actor ? (
          <div className="app-shell">
            <Sidebar actor={actor} authMode={authMode} />
            <main className="app-main">{children}</main>
          </div>
        ) : (
          <main>{children}</main>
        )}
      </body>
    </html>
  );
}
