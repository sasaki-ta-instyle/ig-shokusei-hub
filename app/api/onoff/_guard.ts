/**
 * 入退社の API（CSV 出力）の入口。未ログイン 401・onoff.use が無ければ 403（app/onoff/_lib/guard.ts と同じ判定）。
 */
import "server-only";
import { assertCan } from "@/lib/authz";
import { requireActor } from "@/lib/session";

export async function requireOnoffApi(): Promise<void> {
  const actor = await requireActor();
  assertCan(actor, "onoff.use", null);
}

/** ?key=123 の id（無ければ null、形が違えば undefined）。 */
export function readIdParam(url: URL, key: string): number | null | undefined {
  const raw = url.searchParams.get(key);
  if (raw === null || raw === "") return null;
  return /^\d{1,9}$/.test(raw) && Number(raw) > 0 ? Number(raw) : undefined;
}
