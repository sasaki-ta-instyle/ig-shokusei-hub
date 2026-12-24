/**
 * 「今ログインしているのは誰か」を返す（Server Component / Server Action / Route Handler 用）。
 * 権限の判定はしない。判定は lib/authz.ts の can / assertCan に actor を渡して行う。
 */
import "server-only";
import { cache } from "react";
import { cookies } from "next/headers";
import { forbidden, redirect, unauthorized } from "next/navigation";
import { and, asc, eq, isNull } from "drizzle-orm";
import { db, schema } from "@/db/client";
import { resolveSession, SESSION_COOKIE } from "@/lib/auth";
import { getAuthMode, VIEW_AS_COOKIE } from "@/lib/auth-mode";
import type { Actor } from "@/lib/authz";
import { effectiveRole, parseViewMode, VIEW_MODE_COOKIE, type ViewMode } from "@/lib/view-mode";
import { todayIso } from "@/lib/dates";
import { loginAllowed } from "@/lib/external";

export type { Actor } from "@/lib/authz";

/** mode は管理者の見え方（null は自分の役割）。管理者でない人には効かない。 */
export async function loadActor(memberId: number, mode: ViewMode | null = null): Promise<Actor | null> {
  const [m] = await db
    .select({
      id: schema.members.id,
      name: schema.members.name,
      role: schema.members.role,
      isAdmin: schema.members.isAdmin,
      isOwner: schema.members.isOwner,
      canCreateProject: schema.members.canCreateProject,
      isBackoffice: schema.members.isBackoffice,
      primaryShokuseiId: schema.members.primaryShokuseiId,
      isExternal: schema.members.isExternal,
      externalExpiresOn: schema.members.externalExpiresOn,
    })
    .from(schema.members)
    .where(and(eq(schema.members.id, memberId), isNull(schema.members.archivedAt)))
    .limit(1);
  if (!m) return null;
  // 外部の人は期限を過ぎたら、すでにあるセッションも次のリクエストからだれでもない（未ログイン）にする
  if (!loginAllowed(m, todayIso())) return null;
  if (m.isExternal) return loadExternalActor(m);

  const extra = await db
    .select({ shokuseiId: schema.memberShokusei.shokuseiId })
    .from(schema.memberShokusei)
    .where(eq(schema.memberShokusei.memberId, memberId));
  const subs = await db
    .select({ id: schema.members.id })
    .from(schema.members)
    .where(and(eq(schema.members.leadMemberId, memberId), isNull(schema.members.archivedAt)));

  const shokuseiIds = new Set<number>(extra.map((r) => r.shokuseiId));
  if (m.primaryShokuseiId !== null) shokuseiIds.add(m.primaryShokuseiId);
  const viewMode = m.isAdmin ? mode : null;
  // 管理者が「オーナー」の見え方を選んだら、オーナーと同じ形にする（職制・部下なし、オーナーの印）
  const asOwner = viewMode === "owner";

  return {
    id: m.id,
    name: m.name,
    role: effectiveRole(m.isAdmin, m.role, mode),
    baseRole: m.role,
    isAdmin: m.isAdmin,
    isOwner: m.isOwner || asOwner,
    canCreateProject: m.canCreateProject,
    isBackoffice: asOwner ? false : m.isBackoffice,
    viewMode,
    primaryShokuseiId: asOwner ? null : m.primaryShokuseiId,
    shokuseiIds: asOwner ? new Set<number>() : shokuseiIds,
    subordinateIds: asOwner ? new Set<number>() : new Set(subs.map((s) => s.id)),
  };
}

/**
 * 外部の人の Actor。役割はメンバー・職制と部下なし・印なし（DB の CHECK でも止めている）。見え方の切り替えも効かない。
 * 見てよい職制DB・会社DB は external_access から読む。
 */
async function loadExternalActor(m: { id: number; name: string }): Promise<Actor> {
  const access = await db
    .select({ shokuseiId: schema.externalAccess.shokuseiId, companyId: schema.externalAccess.companyId })
    .from(schema.externalAccess)
    .where(eq(schema.externalAccess.memberId, m.id));
  return {
    id: m.id,
    name: m.name,
    role: "member",
    baseRole: "member",
    isAdmin: false,
    isOwner: false,
    canCreateProject: false,
    isBackoffice: false,
    isExternal: true,
    externalShokuseiIds: new Set(access.map((a) => a.shokuseiId).filter((x): x is number => x !== null)),
    externalCompanyIds: new Set(access.map((a) => a.companyId).filter((x): x is number => x !== null)),
    viewMode: null,
    primaryShokuseiId: null,
    shokuseiIds: new Set<number>(),
    subordinateIds: new Set<number>(),
  };
}

/** open モードで cookie が無いときに表示する人 = 管理者のうち並び順が先頭の人（seed では佐々木）。 */
async function defaultViewAsMemberId(): Promise<number | null> {
  const [m] = await db
    .select({ id: schema.members.id })
    .from(schema.members)
    .where(and(eq(schema.members.isAdmin, true), isNull(schema.members.archivedAt)))
    .orderBy(asc(schema.members.sortOrder), asc(schema.members.id))
    .limit(1);
  return m?.id ?? null;
}

/** igsh_viewas の値を member id に。数字でなければ null。 */
export function parseViewAs(raw: string | undefined): number | null {
  if (!raw || !/^\d{1,9}$/.test(raw)) return null;
  const n = Number(raw);
  return n > 0 ? n : null;
}

/**
 * 現在のメンバー。未ログインなら null。1 リクエスト内ではキャッシュされる。
 * - password モード：igsh_session のセッション
 * - open モード：igsh_viewas のメンバー（無い・無効なら管理者のうち並び順が先頭の人）。role・職制・上長はそのメンバーのもの
 * どちらのモードでも authz の判定は同じ。管理者は cookie igsh_view（lib/view-mode.ts）で、管理者・オーナー・職制長・上長・メンバーの見え方を切り替える（既定は自分の役割）。
 */
export const getActor = cache(async (): Promise<Actor | null> => {
  const store = await cookies();
  const mode = parseViewMode(store.get(VIEW_MODE_COOKIE)?.value);
  if (getAuthMode() === "open") {
    const viewAs = parseViewAs(store.get(VIEW_AS_COOKIE)?.value);
    const actor = viewAs !== null ? await loadActor(viewAs, mode) : null;
    if (actor) return actor;
    const fallback = await defaultViewAsMemberId();
    return fallback !== null ? loadActor(fallback, mode) : null;
  }
  const sid = store.get(SESSION_COOKIE)?.value;
  const memberId = await resolveSession(sid);
  if (memberId === null) return null;
  return loadActor(memberId, mode);
});

/**
 * 外部の人を通すか。既定は通さない（403）：外部の人が使えるページは、ホーム・職制DB・プロジェクト・会社DB だけで、
 * そこだけが { allowExternal: true } を付けて呼ぶ（付け忘れたページ・Server Action・API は外部の人に閉じたままになる）。
 * 通したページの中の出し分けは lib/authz の can（EXTERNAL_RULES）で行う。
 */
export type RequireOptions = { allowExternal?: boolean };

function rejectExternal(actor: Actor, opts: RequireOptions | undefined) {
  if (actor.isExternal === true && opts?.allowExternal !== true) forbidden();
}

/** ページ用：未ログインなら /login へ。外部の人は allowExternal のページだけ（ほかは 403）。 */
export async function requireActorPage(opts?: RequireOptions): Promise<Actor> {
  const actor = await getActor();
  if (!actor) redirect("/login");
  rejectExternal(actor, opts);
  return actor;
}

/** Server Action / Route Handler 用：未ログインなら 401（unauthorized()）。外部の人は allowExternal のものだけ（ほかは 403）。 */
export async function requireActor(opts?: RequireOptions): Promise<Actor> {
  const actor = await getActor();
  if (!actor) unauthorized();
  rejectExternal(actor, opts);
  return actor;
}
