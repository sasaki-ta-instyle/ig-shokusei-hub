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
