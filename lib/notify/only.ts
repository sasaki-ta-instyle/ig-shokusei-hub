/**
 * 送る相手を絞る（試しに一部の人だけへ送るとき）。env NOTIFY_ONLY にメールの @ より前（人のページの handle と同じ）をカンマ区切りで書く。
 * 書いていない・空なら全員に送る。書いてあれば、そこに無い人には送らず skipped に「試しの送り先に入っていない」と出す。
 */
export function parseNotifyOnly(raw: string | undefined): ReadonlySet<string> | null {
  const list = (raw ?? "")
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter((s) => s.length > 0);
  return list.length > 0 ? new Set(list) : null;
}

/** 送ってよい人か。only が null なら全員。メールが無い人は only があるときは送らない。 */
export function inNotifyOnly(only: ReadonlySet<string> | null, email: string | null): boolean {
  if (only === null) return true;
  if (!email) return false;
  const handle = email.split("@")[0]?.trim().toLowerCase() ?? "";
  return handle.length > 0 && only.has(handle);
}

export const NOT_IN_NOTIFY_ONLY = "試しの送り先に入っていない（NOTIFY_ONLY）";
