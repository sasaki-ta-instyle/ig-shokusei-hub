import type { NextConfig } from "next";

const APP_NAME = "ig-shokusei-hub";

// 本番（ConoHa）は /ig-shokusei-hub 配下、Vercel プレビューはルート直下。
const isVercel = process.env.VERCEL === "1";
const basePath = isVercel ? "" : `/${APP_NAME}`;

const nextConfig: NextConfig = {
  output: "standalone",
  basePath,
  assetPrefix: basePath || undefined,
  trailingSlash: false,
  reactStrictMode: true,
  experimental: {
    // forbidden() / unauthorized() で本物の 403 / 401 を返すため（lib/authz.ts・lib/session.ts）
    authInterrupts: true,
  },
  env: {
    NEXT_PUBLIC_BASE_PATH: basePath,
  },
};

export default nextConfig;
