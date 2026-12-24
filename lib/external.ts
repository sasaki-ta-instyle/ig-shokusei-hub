/**
 * 外部の人（members.is_external。外部コンサル・派遣・業務委託）の決まり（純関数。テストは tests/external.test.ts）。
 * - ログインしてよいか（有効期限・Google のドメイン）
 * - 見てよい範囲の中で、どの行を出すか（職制DB のタスク・会社DB のプロジェクトとタスク）
 * 権限そのもの（どの操作を許すか）は lib/authz.ts の EXTERNAL_RULES。DB の読み書きはしない。
 */

/** 外部の人の印と有効期限（members.is_external / external_expires_on 'YYYY-MM-DD'）。 */
export type ExternalFlags = { isExternal: boolean; externalExpiresOn: string | null };

/**
 * ログイン・セッションを通してよいか。社員はいつも true（期限は外部の人だけのもの）。
 * 外部の人は期限なし（null）か、今日（日本時間 'YYYY-MM-DD'）が期限の日以前のときだけ。
 */
export function loginAllowed(m: ExternalFlags, today: string): boolean {
  if (!m.isExternal) return true;
  return m.externalExpiresOn === null || today <= m.externalExpiresOn;
}

export type LoginDecision = { ok: true; memberId: number } | { ok: false; code: "domain" | "nomember" | "expired" };

/**
 * Google ログインを通すか。
 * - candidates：メール（小文字）が一致する、アーカイブしていないメンバー（ふつうは 0 人か 1 人）
 * - inAllowedDomain：Workspace のドメイン（hd）とメールのドメインが GOOGLE_ALLOWED_DOMAIN か
 *
 * 社内のドメインの人は今までどおり：1 人に一致すれば通す（0 人・2 人以上は nomember）。
 * 社内のドメイン以外は、外部の印のある人に 1 人だけ一致したときだけ通す。一致しない・社員に一致したときは今までと同じ domain で断る
 * （社内のドメイン以外のメールで社員としては入れない）。外部の人で期限を過ぎていれば expired。
 */
export function decideGoogleLogin(input: {
  inAllowedDomain: boolean;
  candidates: readonly ({ id: number } & ExternalFlags)[];
  today: string;
}): LoginDecision {
  const { inAllowedDomain, candidates, today } = input;
  if (candidates.length !== 1) return { ok: false, code: inAllowedDomain ? "nomember" : "domain" };
  const [m] = candidates;
  if (!inAllowedDomain && !m.isExternal) return { ok: false, code: "domain" };
  if (!loginAllowed(m, today)) return { ok: false, code: "expired" };
  return { ok: true, memberId: m.id };
}

/**
 * 職制DB のプロジェクトを外部の人が見るときに出すタスク。
 * プロジェクトのメンバー（主を含む）ならそのプロジェクトのタスク全部、そうでなければ自分が担当のタスクだけ。
 * プロジェクト自体を見てよいかは呼ぶ側で can(actor, "project.view") を通しておく。
 */
export function externalVisibleTasks<T extends { assigneeMemberId: number | null }>(
  memberId: number,
  project: { memberIds: readonly number[] },
  tasks: readonly T[],
): T[] {
  if (project.memberIds.includes(memberId)) return [...tasks];
  return tasks.filter((t) => t.assigneeMemberId === memberId);
}

type SheetProjectLike = { pjId: string; ownerMemberId: number | null };
type SheetTaskLike = { pjId: string | null; assigneeMemberId: number | null; collaboratorMemberIds: readonly number[] };

/**
 * 会社DB の写しのうち、外部の人に出すプロジェクトとタスク（見てよい会社かは呼ぶ側で can(actor, "company.view") を通しておく）。
 * - プロジェクト：本人が責任者か、本人が担当・作業に関わる人のタスクがあるもの
 * - タスク：本人が責任者のプロジェクトのタスク全部と、本人が担当・作業に関わる人のタスク
 */
export function externalCompanyRows<P extends SheetProjectLike, T extends SheetTaskLike>(
  memberId: number,
  projects: readonly P[],
  tasks: readonly T[],
): { projects: P[]; tasks: T[] } {
  const owned = new Set(projects.filter((p) => p.ownerMemberId === memberId).map((p) => p.pjId));
  const involved = (t: T) => t.assigneeMemberId === memberId || t.collaboratorMemberIds.includes(memberId);
  const visibleTasks = tasks.filter((t) => involved(t) || (t.pjId !== null && owned.has(t.pjId)));
  const touched = new Set(visibleTasks.filter(involved).map((t) => t.pjId).filter((x): x is string => x !== null));
  return {
    projects: projects.filter((p) => owned.has(p.pjId) || touched.has(p.pjId)),
    tasks: visibleTasks,
  };
}
