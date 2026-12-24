/**
 * メンバーのメール・名前の決まり（管理 → メンバーの保存と、入退社の「職制ハブに登録する」で共通）。純関数。
 * メールの @ より前が人のページの URL（/<handle>）になるので、画面のルート名と同じ・他の人と同じものは止める。
 * CSV 取り込み（lib/members/csv-import.ts）は行番号つきでまとめて出すため、同じ規則を自分で持っている。
 */
import { handleOf, isReservedHandle } from "@/lib/talent/handle";

export const MEMBER_EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export type MemberIdentityRow = { id: number; name: string; email: string | null };

/** メール（小文字にそろえたもの）の問題。無ければ null。selfId は自分（編集のとき）。 */
export function memberEmailError(email: string, others: readonly MemberIdentityRow[], selfId: number | null): string | null {
  if (!MEMBER_EMAIL_RE.test(email)) return "メールの形が正しくありません";
  const handle = handleOf(email);
  if (handle === null) return null;
  if (isReservedHandle(handle)) return `メールの @ より前「${handle}」は画面の URL と同じなので使えません（人のページが開けなくなります）`;
  const clash = others.find((o) => o.id !== selfId && handleOf(o.email) === handle);
  if (clash) return `メールの @ より前「${handle}」が ${clash.name} さんと同じです（人のページの URL が重なります）`;
  return null;
}

/** 外部の人のメール（Gmail など、どのドメインでもよい）：形と、同じメールの人がいないか。人のページは持たないので URL の重なりは見ない。 */
export function externalEmailError(email: string, others: readonly MemberIdentityRow[], selfId: number | null): string | null {
  if (!MEMBER_EMAIL_RE.test(email)) return "メールの形が正しくありません";
  const same = others.find((o) => o.id !== selfId && o.email?.toLowerCase() === email);
  if (same) return `メール ${email} は ${same.name} さんが使っています`;
  return null;
}

/** 管理 → メンバーの保存で、外部の人の決まりに合うか確かめる形。 */
export type ExternalMemberDraft = {
  id: number | null;
  isExternal: boolean;
  email: string | null;
  role: string;
  isAdmin: boolean;
  isOwner: boolean;
  canCreateProject: boolean;
  isBackoffice: boolean;
  primaryShokuseiId: number | null;
  extraShokuseiIds: readonly number[];
  leadMemberId: number | null;
  externalShokuseiIds: readonly number[];
  externalCompanyIds: readonly number[];
};

/**
 * 外部の人の決まり（docs/spec.md §3「外部」）。問題があれば理由、無ければ null。
 * - 外部の人は上長にできない（社員の上長にも外部の人にも）
 * - 外部の人は役割（職制長・上長）・管理者・オーナー・労務・総務・プロジェクトを作れるの印を持たない
 * - 外部の人は職制（主な職制・兼務）と上長を持たない（見てよい範囲は external_access で別に決める）
 * - 外部の人はログインに使うメールが要り、見てよい職制DB か会社DB を 1 つ以上持つ
 */
export function externalMemberError(
  m: ExternalMemberDraft,
  others: readonly { id: number; name: string; isExternal: boolean; leadMemberId: number | null; archivedAt: Date | null }[],
): string | null {
  const lead = m.leadMemberId === null ? undefined : others.find((o) => o.id === m.leadMemberId);
  if (lead?.isExternal) return "外部の人は上長にできません";
  if (!m.isExternal) return null;
  if (m.role !== "member" || m.isAdmin || m.isOwner || m.canCreateProject || m.isBackoffice) {
    return "外部の人は役割（職制長・上長）や、管理者・オーナー・労務・総務・プロジェクトを作れるの印を持てません";
  }
  if (m.primaryShokuseiId !== null || m.extraShokuseiIds.length > 0 || m.leadMemberId !== null) {
    return "外部の人は主な職制・兼務・上長を持てません（見てよい職制DB で選んでください）";
  }
  if (!m.email) return "外部の人にはログインに使うメールを入れてください";
  if (m.externalShokuseiIds.length === 0 && m.externalCompanyIds.length === 0) return "外部の人には、見てよい職制DB か会社DB を 1 つ以上選んでください";
  const reports = m.id === null ? [] : blockingReports(m.id, others);
  if (reports.length > 0) return `${reports.join("・")} さんの上長になっているため、外部の人にはできません`;
  return null;
}

/** 入退社から登録するときのメール：会社のドメイン（GOOGLE_ALLOWED_DOMAIN、無ければ instyle.group）だけ。重なりも止める。 */
export function newHubMemberError(name: string, email: string, others: readonly MemberIdentityRow[], domain: string): string | null {
  if (!email.endsWith(`@${domain}`)) return `メールは @${domain} のアドレスにしてください（Google ログインに使います）`;
  const e = memberEmailError(email, others, null);
  if (e) return e;
  const sameEmail = others.find((o) => o.email?.toLowerCase() === email);
  if (sameEmail) return `メール ${email} は ${sameEmail.name} さんが使っています`;
  if (others.some((o) => o.name === name)) return `同じ名前のメンバー（${name}）がいます。名前を変えて登録してください`;
  return null;
}

export function hubEmailDomain(): string {
  return process.env.GOOGLE_ALLOWED_DOMAIN?.trim().toLowerCase() || "instyle.group";
}

/** 上長として持っている在籍中の人（アーカイブを止める理由）。 */
export function blockingReports(memberId: number, others: readonly { id: number; name: string; leadMemberId: number | null; archivedAt: Date | null }[]): string[] {
  return others.filter((o) => o.id !== memberId && o.leadMemberId === memberId && o.archivedAt === null).map((o) => o.name);
}
