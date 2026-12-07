/**
 * basePath（本番 /ig-shokusei-hub、Vercel は空）を付けた URL。
 * fetch で自前の API を叩くときに使う（next/link・redirect は Next が自動で付けるので不要）。
 */
export const BASE_PATH = process.env.NEXT_PUBLIC_BASE_PATH ?? "";

export function withBasePath(path: string): string {
  return `${BASE_PATH}${path.startsWith("/") ? path : `/${path}`}`;
}
