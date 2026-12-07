/** 段階 2 の API を呼ぶ（クライアント用）。失敗は利用者向けの文言にして返す（例外は投げない）。 */
import { withBasePath } from "@/lib/base-path";

export type SendResult<T = Record<string, unknown>> = { ok: true; data: T } | { ok: false; status: number; error: string };

export async function send<T = Record<string, unknown>>(
  method: "POST" | "PUT" | "PATCH" | "DELETE",
  path: string,
  body?: unknown,
): Promise<SendResult<T>> {
  let res: Response;
  try {
    res = await fetch(withBasePath(path), {
      method,
      headers: body === undefined ? undefined : { "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    return { ok: false, status: 0, error: "通信できませんでした" };
  }
  if (res.ok) return { ok: true, data: (await res.json().catch(() => ({}))) as T };
  if (res.status === 403) return { ok: false, status: 403, error: "この操作の権限がありません" };
  if (res.status === 401) return { ok: false, status: 401, error: "ログインし直してください" };
  if (res.status === 404) return { ok: false, status: 404, error: "見つかりません（消された可能性があります）" };
  const j = (await res.json().catch(() => null)) as { error?: unknown } | null;
  return { ok: false, status: res.status, error: typeof j?.error === "string" ? j.error : `保存できませんでした（${res.status}）` };
}
