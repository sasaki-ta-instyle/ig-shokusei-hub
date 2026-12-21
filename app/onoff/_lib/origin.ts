/**
 * 公開 URL のオリジン（現場フォームのリンクを画面に出すとき）。APP_ORIGIN があればそれ、無ければリクエストのヘッダから。
 */
import "server-only";
import { headers } from "next/headers";
import { withBasePath } from "@/lib/base-path";

export async function publicUrl(path: string): Promise<string> {
  const env = process.env.APP_ORIGIN?.trim().replace(/\/+$/, "");
  if (env) return `${env}${withBasePath(path)}`;
  const h = await headers();
  return `${h.get("x-forwarded-proto") ?? "http"}://${h.get("x-forwarded-host") ?? h.get("host")}${withBasePath(path)}`;
}
