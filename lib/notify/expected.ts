/**
 * ログ・目標シートの「書くことになっている人か」（純関数 ＋ 読み込み）。
 * 通知で人に「未入力」と言うので、分からない人には言わない（fail-closed）。次のどれかに当たる人は対象にしない。
 *
 * - アーカイブ済み・代表・外部の人
 * - 職制が 1 つも無い（ログは職制を選んで書くので書けない）
 * - 入社日（members.hire_date ＝ 社員の入社日の写し）が未登録。または入社日がその週の月曜（目標シートは期限）より後
 * - ひも付いた社員（hr_people）が無い・退職（LEFT）・退職日がその週の締めの日（目標シートは期限）より前
 * - その週の月曜（目標シートは期限）の時点でグレード I（社長）か、雇用区分が社員以外（アルバイト・派遣・業務委託）
 *   （PL の人件費と同じ線 lib/pl/wage.ts の isExpensedOn。この人たちがログ・目標シートを書く決まりかは決まっていない）
 */
import { isExpensedOn, type EmploymentChangeIn, type GradeChangeIn } from "@/lib/pl/wage";
import type { NotifyMember } from "./digest";
import { OWNER_LABEL } from "@/lib/master-labels";

export type MemberFacts = {
  /** members.hire_date 'YYYY-MM-DD'。 */
  hireDate: string | null;
  /** ひも付いた社員。無ければ null。 */
  person: { status: "ACTIVE" | "LEFT"; leaveDate: string | null } | null;
  grades: readonly GradeChangeIn[];
  employment: readonly EmploymentChangeIn[];
};

/**
 * 書くことになっていない理由（なっているなら null）。
 * from = 在籍していてほしい最初の日（ログは週の月曜、目標シートは期限）、to = 最後の日（ログは週の締めの日、目標シートは期限）。
 */
export function notExpectedReason(
  m: Pick<NotifyMember, "archived" | "isOwner" | "shokuseiIds" | "isExternal">,
  facts: MemberFacts | undefined,
  from: string,
  to: string,
): string | null {
  if (m.archived) return "アーカイブ済み";
  if (m.isOwner) return OWNER_LABEL;
  if (m.isExternal === true) return "外部の人";
  if (m.shokuseiIds.length === 0) return "職制なし";
  if (!facts) return "記録なし";
  if (facts.hireDate === null) return "入社日が未登録";
  if (facts.hireDate > from) return "入社前";
  if (facts.person === null) return "社員の台帳にひも付いていない";
  if (facts.person.status !== "ACTIVE") return "退職";
  if (facts.person.leaveDate !== null && facts.person.leaveDate < to) return "退職日のあと";
  if (isExpensedOn({ grades: facts.grades, employment: facts.employment }, from)) return "グレード I か社員以外";
  return null;
}

/** メンバー id → MemberFacts（DB を読む。プロバイダの collect から呼ぶ）。 */
export async function loadMemberFacts(): Promise<Map<number, MemberFacts>> {
  const { db, schema } = await import("@/db/client");
  const { isNotNull } = await import("drizzle-orm");
  const { isoDate } = await import("@/lib/onoff/dates");
  const [members, people, grades, employment] = await Promise.all([
    db.select({ id: schema.members.id, hireDate: schema.members.hireDate }).from(schema.members),
    db
      .select({ memberId: schema.hrPeople.memberId, status: schema.hrPeople.status, leaveDate: schema.hrPeople.leaveDate })
      .from(schema.hrPeople)
      .where(isNotNull(schema.hrPeople.memberId)),
    db.select({ memberId: schema.gradeChanges.memberId, effectiveOn: schema.gradeChanges.effectiveOn, grade: schema.gradeChanges.grade }).from(schema.gradeChanges),
    db.select({ memberId: schema.employmentChanges.memberId, effectiveOn: schema.employmentChanges.effectiveOn, category: schema.employmentChanges.category }).from(schema.employmentChanges),
  ]);
  const out = new Map<number, MemberFacts & { grades: GradeChangeIn[]; employment: EmploymentChangeIn[] }>();
  for (const m of members) out.set(m.id, { hireDate: m.hireDate, person: null, grades: [], employment: [] });
  for (const p of people) {
    const f = p.memberId === null ? undefined : out.get(p.memberId);
    if (f) f.person = { status: p.status, leaveDate: p.leaveDate ? isoDate(p.leaveDate) : null };
  }
  for (const { memberId, ...g } of grades) out.get(memberId)?.grades.push(g);
  for (const { memberId, ...e } of employment) out.get(memberId)?.employment.push(e);
  return out;
}
