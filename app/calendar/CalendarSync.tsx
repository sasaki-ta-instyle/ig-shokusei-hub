"use client";
/**
 * カレンダー画面の「Google カレンダーと連携」欄（自分の分だけ）。
 * - 職制ハブ → Google：iCal フィードの URL をコピーして、Google カレンダーの「URL で追加」に貼る
 * - Google → 職制ハブ：Google カレンダーをつなぐと、自分の予定がこのカレンダーに重なる（AUTH_MODE=google のときだけ）
 */
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { ArrowsClockwise, Copy, GoogleLogo, LinkBreak } from "@phosphor-icons/react";
import { Button } from "@/components/ui";
import { withBasePath } from "@/lib/base-path";
import { disconnectGoogleCalendar, issueCalendarFeedToken } from "@/lib/actions/calendar-sync";

const GCAL_MESSAGES: Record<string, string> = {
  connected: "Google カレンダーをつなぎました。",
  cancel: "Google カレンダーの接続を取りやめました。",
  mismatch: "職制ハブに登録されたメールと同じ Google アカウントを選んでください。",
  noscope: "カレンダーの読み取りが許可されませんでした。もう一度つないで、カレンダーにチェックを入れてください。",
  norefresh: "Google から接続の鍵を受け取れませんでした。もう一度つないでください。",
  domain: "@instyle.group の Google アカウントを選んでください。",
  invalid: "Google からの応答を確認できませんでした。もう一度お試しください。",
  state: "接続の途中で時間が切れました。もう一度お試しください。",
  unverified: "メールアドレスが確認されていない Google アカウントです。",
};

export function CalendarSync({
  feedUrl,
  googleMode,
  googleConnected,
  googleError,
  gcalStatus,
}: {
  feedUrl: string | null;
  googleMode: boolean;
  googleConnected: boolean;
  /** Google の予定を読めなかった理由（接続が切れた等）。 */
  googleError: string | null;
  gcalStatus: string | null;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [copied, setCopied] = useState(false);
  const status = gcalStatus && Object.hasOwn(GCAL_MESSAGES, gcalStatus) ? GCAL_MESSAGES[gcalStatus] : null;

  const run = (fn: () => Promise<{ ok: boolean }>) =>
    startTransition(async () => {
      await fn();
      setCopied(false);
      router.refresh();
    });

  return (
    <details className="rounded-[var(--r)] bg-surface p-4" open={Boolean(status)}>
      <summary className="cursor-pointer text-sm font-semibold">Google カレンダーと連携</summary>
      <div className="mt-4 grid gap-6 md:grid-cols-2">
        <section className="flex flex-col gap-2">
          <h4 className="text-sm">職制ハブの予定を Google カレンダーに出す</h4>
          <p className="text-xs text-muted">
            下の URL を Google カレンダーの「他のカレンダー ＋ → URL で追加」に貼ります。自分が見られるタスクの締め切り・議事録・プロジェクトの終了日が出ます。Google
            側の更新は数時間おきです。URL は自分専用なので人に渡さないでください。
          </p>
          {feedUrl ? (
            <>
              <input className="input num text-xs" readOnly value={feedUrl} onFocus={(e) => e.currentTarget.select()} aria-label="iCal フィードの URL" />
              <div className="flex flex-wrap gap-2">
                <Button
                  size="sm"
                  variant="primary"
                  icon={<Copy size={16} />}
                  onClick={async () => {
                    await navigator.clipboard.writeText(feedUrl);
                    setCopied(true);
                  }}
                >
                  {copied ? "コピーしました" : "URL をコピー"}
                </Button>
                <Button size="sm" variant="ghost" icon={<ArrowsClockwise size={16} />} disabled={pending} onClick={() => run(issueCalendarFeedToken)}>
                  URL を作り直す（古い URL は使えなくなる）
                </Button>
              </div>
            </>
          ) : (
            <div>
              <Button size="sm" variant="primary" disabled={pending} onClick={() => run(issueCalendarFeedToken)}>
                自分用の URL を発行
              </Button>
            </div>
          )}
        </section>

        <section className="flex flex-col gap-2">
          <h4 className="text-sm">Google カレンダーの予定をここに重ねる</h4>
          {googleMode ? (
            googleConnected ? (
              <>
                <p className="text-xs text-muted">自分の Google カレンダー（メイン）の予定を灰色で表示しています。読み取りだけで、Google 側は書き換えません。</p>
                {googleError ? <div className="field-error">{googleError}</div> : null}
                <div className="flex flex-wrap gap-2">
                  {googleError ? (
                    <a className="btn btn-primary btn-sm" href={withBasePath("/api/auth/google/start?purpose=calendar")}>
                      <GoogleLogo size={16} />
                      つなぎ直す
                    </a>
                  ) : null}
                  <Button size="sm" variant="ghost" icon={<LinkBreak size={16} />} disabled={pending} onClick={() => run(disconnectGoogleCalendar)}>
                    接続を外す
                  </Button>
                </div>
              </>
            ) : (
              <>
                <p className="text-xs text-muted">
                  自分の Google カレンダーの予定を、このカレンダーに重ねて表示します（読み取りだけ）。見えるのは自分の予定だけで、他のメンバーには出ません。
                </p>
                <div>
                  <a className="btn btn-primary btn-sm" href={withBasePath("/api/auth/google/start?purpose=calendar")}>
                    <GoogleLogo size={16} />
                    Google カレンダーをつなぐ
                  </a>
                </div>
              </>
            )
          ) : (
            <p className="text-xs text-muted">Google アカウントでのログインに切り替えると使えます。</p>
          )}
        </section>
      </div>
      {status ? <p className="mt-4 text-sm">{status}</p> : null}
    </details>
  );
}
