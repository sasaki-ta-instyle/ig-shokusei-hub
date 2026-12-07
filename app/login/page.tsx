/**
 * /login
 * - AUTH_MODE=password：名前を選んでパスワード（POST /api/auth/login）
 * - AUTH_MODE=open    ：「表示する人」を選ぶ画面（パスワードなし）
 */
import { redirect } from "next/navigation";
import { asc, isNull } from "drizzle-orm";
import { db, schema } from "@/db/client";
import { getAuthMode } from "@/lib/auth-mode";
import { getActor } from "@/lib/session";
import { ROLE_LABEL } from "@/lib/master-labels";
import { LoginForm } from "./LoginForm";
import { ViewAsPicker } from "./ViewAsPicker";


/** ?next= は自アプリ内のパスだけ許す（オープンリダイレクト防止）。 */
function safeNext(raw: string | string[] | undefined): string {
  const v = typeof raw === "string" ? raw : "";
  return v.startsWith("/") && !v.startsWith("//") && !v.includes("\\") ? v : "/";
}

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ next?: string | string[] }> }) {
  const mode = getAuthMode();
  const next = safeNext((await searchParams).next);

  if (mode === "password" && (await getActor())) redirect(next);

  const members = await db
    .select({ id: schema.members.id, name: schema.members.name, role: schema.members.role })
    .from(schema.members)
    .where(isNull(schema.members.archivedAt))
    .orderBy(asc(schema.members.sortOrder), asc(schema.members.id));
  const options = members.map((m) => ({ id: m.id, name: m.name, roleLabel: ROLE_LABEL[m.role] }));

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
