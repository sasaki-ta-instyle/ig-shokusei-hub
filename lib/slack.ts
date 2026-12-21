/**
 * Slack への送り方（Bot Token の DM）。SDK は使わず fetch で chat.postMessage を呼ぶ。
 * channel にユーザー ID（U…）を渡すと、Bot とその人の DM に届く。Bot に chat:write の権限が要る。毎朝の通知（lib/notify）が使う。
 */
import "server-only";

const SLACK_USER_ID = /^[UW][A-Z0-9]{2,20}$/;

export type SlackSendResult = { ok: true } | { ok: false; error: string };

export async function sendSlackDm(token: string, userId: string, text: string, blocks: unknown[]): Promise<SlackSendResult> {
  if (!SLACK_USER_ID.test(userId)) return { ok: false, error: "invalid_user_id" };
  try {
    const res = await fetch("https://slack.com/api/chat.postMessage", {
      method: "POST",
      headers: { "Content-Type": "application/json; charset=utf-8", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ channel: userId, text, blocks, unfurl_links: false }),
      signal: AbortSignal.timeout(10_000),
    });
    const body = (await res.json().catch(() => null)) as { ok?: boolean; error?: string } | null;
    if (!res.ok || !body?.ok) return { ok: false, error: body?.error ?? `http_${res.status}` };
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.name : "fetch_failed" };
  }
}

/**
 * メールアドレスから Slack のユーザー ID を引く（users.lookupByEmail。Bot に users:read.email の権限が要る）。
 * 見つからない・失敗したら null（送らずに結果に出す）。
 */
export async function lookupSlackUserId(token: string, email: string): Promise<string | null> {
  try {
    const res = await fetch(`https://slack.com/api/users.lookupByEmail?email=${encodeURIComponent(email)}`, {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(10_000),
    });
    const body = (await res.json().catch(() => null)) as { ok?: boolean; user?: { id?: string } } | null;
    const id = body?.ok ? body.user?.id : undefined;
    return id && SLACK_USER_ID.test(id) ? id : null;
  } catch {
    return null;
  }
}
