/**
 * /login
 * - AUTH_MODE=password：名前を選んでパスワード（POST /api/auth/login）
 * - AUTH_MODE=google  ：Google（@GOOGLE_ALLOWED_DOMAIN）でログイン（/api/auth/google/start）
 * - AUTH_MODE=open    ：「表示する人」を選ぶ画面（パスワードなし）
 */
import { redirect } from "next/navigation";
import { asc } from "drizzle-orm";
import { db, schema } from "@/db/client";
import { getAuthMode } from "@/lib/auth-mode";
import { withBasePath } from "@/lib/base-path";
import { getActor } from "@/lib/session";
import { EXTERNAL_LABEL, memberRoleLabel } from "@/lib/master-labels";
import { loginableMembers } from "@/lib/members/scope";
import { todayIso } from "@/lib/dates";
import { LoginForm } from "./LoginForm";
import { ViewAsPicker } from "./ViewAsPicker";
import { Logo } from "@/components/shell/Logo";

/** /login?error= の理由（/api/auth/google/callback が付ける）。知らない値は出さない。 */
const GOOGLE_ERRORS: Record<string, string> = {
  domain: "@instyle.group の Google アカウントでログインしてください。",
  nomember: "このアカウントはメンバーに登録されていません。管理者にメールアドレスの登録を頼んでください。",
  expired: "このアカウントの利用期限が過ぎています。続けて使うときは、担当の方に期限の延長を頼んでください。",
  unverified: "メールアドレスが確認されていない Google アカウントです。",
  cancel: "ログインを取りやめました。",
  state: "ログインの途中で時間が切れました。もう一度お試しください。",
  invalid: "Google からの応答を確認できませんでした。もう一度お試しください。",
  disabled: "Google ログインは今使えません。",
};


/** ?next= は自アプリ内のパスだけ許す（オープンリダイレクト防止）。 */
function safeNext(raw: string | string[] | undefined): string {
  const v = typeof raw === "string" ? raw : "";
  return v.startsWith("/") && !v.startsWith("//") && !v.includes("\\") ? v : "/";
}

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string | string[]; error?: string | string[] }>;
}) {
  const mode = getAuthMode();
  const sp = await searchParams;
  const next = safeNext(sp.next);

  if (mode !== "open" && (await getActor())) redirect(next);

  if (mode === "google") {
    const errorKey = typeof sp.error === "string" ? sp.error : "";
    const error = Object.hasOwn(GOOGLE_ERRORS, errorKey) ? GOOGLE_ERRORS[errorKey] : null;
    return (
      <div className="flex min-h-screen items-center justify-center bg-surface p-6">
        <div className="w-full max-w-sm rounded-[var(--r-lg)] bg-bg p-8">
          <Logo className="sidebar-logo" />
          <h3 className="mt-2">職制ハブにログイン</h3>
          <p className="mt-2 text-sm text-muted">INSTYLE GROUP の Google アカウント（@instyle.group）でログインします。</p>
          {/* Route Handler へのフルページ遷移なので Link ではなく a。href は basePath 付き */}
          <a
            href={withBasePath(`/api/auth/google/start?purpose=login&next=${encodeURIComponent(next)}`)}
            className="btn btn-primary mt-6 w-full"
          >
            Google でログイン
          </a>
          {error ? <div className="field-error mt-3">{error}</div> : null}
        </div>
      </div>
    );
  }

  const members = await db
    .select({ id: schema.members.id, name: schema.members.name, role: schema.members.role, isAdmin: schema.members.isAdmin, isExternal: schema.members.isExternal })
    .from(schema.members)
    // ログインできる人だけ（有効期限を過ぎた外部の人は出さない）
    .where(loginableMembers(todayIso()))
    .orderBy(asc(schema.members.sortOrder), asc(schema.members.id));
  const options = members.map((m) => ({ id: m.id, name: m.name, roleLabel: m.isExternal ? EXTERNAL_LABEL : memberRoleLabel(m.role, m.isAdmin) }));

  if (mode === "open") {
    const actor = await getActor();
    return (
      <div className="max-w-3xl">
        <div className="eyebrow mb-2">試験公開</div>
        <h2>表示する人を選ぶ</h2>
        <p className="mt-2 text-muted">
          試験公開の間はパスワードなしで使えます。選んだ人の役割・職制で画面と権限が決まります。
        </p>
        <div className="mt-8">
          <ViewAsPicker members={options} currentId={actor?.id ?? null} next={next} />
        </div>
      </div>
    );
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-surface p-6">
      <div className="w-full max-w-sm rounded-[var(--r-lg)] bg-bg p-8">
        <div className="eyebrow">INSTYLE GROUP</div>
        <h3 className="mt-1">職制ハブにログイン</h3>
        <div className="mt-6">
          <LoginForm members={options} next={next} />
        </div>
      </div>
    </div>
  );
}
