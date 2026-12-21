/**
 * 入退社の定期実行 API（/api/onoff/cron/*）の鍵の確かめ方。ログインの代わりにヘッダの秘密の値で通す（middleware の例外）。
 * - env が無い → "unconfigured"（その機能だけ止める。503）
 * - ヘッダが無い・違う → "unauthorized"（401）
 * 比べるときは長さの違いも漏らさないよう、両方を SHA-256 にしてから timingSafeEqual で比べる。
 */
import { createHash, timingSafeEqual } from "node:crypto";

export type SecretCheck = "ok" | "unconfigured" | "unauthorized";

export function checkSecret(expected: string | undefined, given: string | null): SecretCheck {
  const want = expected?.trim();
  if (!want) return "unconfigured";
  if (!given) return "unauthorized";
  const a = createHash("sha256").update(want).digest();
  const b = createHash("sha256").update(given).digest();
  return timingSafeEqual(a, b) ? "ok" : "unauthorized";
}

/** 通さないときのレスポンス（通すときは null）。 */
export function cronGate(req: Request, envName: string, header: string): Response | null {
  const r = checkSecret(process.env[envName], req.headers.get(header));
  if (r === "unconfigured") return Response.json({ error: `${envName} が設定されていません` }, { status: 503 });
  if (r === "unauthorized") return Response.json({ error: "unauthorized" }, { status: 401 });
  return null;
}
