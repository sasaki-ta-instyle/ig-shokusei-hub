/**
 * 社員（hr_people）と職制ハブのメンバー（members）を 1 人 1 行で持つための決まり（純関数）。DB 側は lib/members/member-person.ts。
 *
 * 項目ごとの持ち主（docs/spec.md §9）
 * - 名前・メール：メンバー。ひも付いた社員の名前・主なアドレスはメンバーの写しで、社員の画面・CSV・案件からは変えない
 * - 入社日・退職日・在籍・雇用区分（入退社の文字）：社員。members.hire_date は社員の入社日の写し
 * - 職制ハブの雇用区分（employment_changes）は、社員の雇用区分の文字を変えたときに適用日と一緒に 1 行足す
 * アーカイブしていないメンバーには、ひも付いた社員がちょうど 1 人いる（DB の members_have_person でも止める）。
 */
import type { EmploymentCategory } from "@/db/schema";
import { isoDate, parseDate } from "./dates";
import { EMPLOYMENT_CATEGORY } from "./options";

/** 社員の画面に出す一言（名前・メールの直し方）。 */
export const MEMBER_OWNED_NOTE = "名前・メールは職制ハブのメンバーで直します";
/** 管理 → メンバー に出す一言（入社日・雇用区分の直し方）。 */
export const PERSON_OWNED_NOTE = "入社日・雇用区分は入退社の社員のページで直します";

export type OwnerMember = { name: string; email: string | null; hireDate: string | null };
export type OwnedPerson = { name: string; email: string | null; emails: string[]; joinDate: Date | null };

/**
 * ひも付いた社員の、メンバーが持つ項目（名前・メール）を変えようとしていないか（変えようとしていれば理由）。
 * 送られてこなかった項目（undefined）は変えないとみなす。メールは小文字で比べる。
 */
export function memberOwnedChangeError(member: { name: string; email: string | null }, next: { name?: string | null; email?: string | null }): string | null {
  const changed: string[] = [];
  if (next.name !== undefined && next.name !== member.name) changed.push("名前");
  if (next.email !== undefined && (next.email?.toLowerCase() ?? null) !== (member.email?.toLowerCase() ?? null)) changed.push("メール");
  return changed.length ? `${changed.join("・")}は職制ハブのメンバー（${member.name}）で直します` : null;
}

/**
 * ひも付いた組を持ち主どおりにそろえる差分（そろっていれば null）。
 * - 社員：名前・主なアドレスはメンバーの値。照合用のアドレス（emails）にメンバーのメール（小文字）を足す
 * - 入社日：社員が空でメンバーにあればメンバーの値を社員に入れる。そのうえで members.hire_date を社員の入社日にする
 */
export function pairSync(
  person: OwnedPerson,
  member: OwnerMember,
): { person: Partial<OwnedPerson> | null; member: { hireDate: string | null } | null } {
  const p: Partial<OwnedPerson> = {};
  if (person.name !== member.name) p.name = member.name;
  if ((person.email ?? null) !== (member.email ?? null)) p.email = member.email;
  const lower = member.email?.toLowerCase() ?? null;
  if (lower && !person.emails.includes(lower)) p.emails = [...person.emails, lower];
  let joinDate = person.joinDate;
  if (joinDate === null && member.hireDate !== null) {
    joinDate = parseDate(member.hireDate);
    if (joinDate) p.joinDate = joinDate;
  }
  const hireDate = joinDate ? isoDate(joinDate) : null;
  return {
    person: Object.keys(p).length ? p : null,
    member: hireDate !== member.hireDate ? { hireDate } : null,
  };
}

/** 入退社の雇用区分の文字 → 職制ハブの区分（選択肢に無い値・空は null）。 */
export function employmentCategoryOrNull(text: string | null | undefined): EmploymentCategory | null {
  return typeof text === "string" && Object.hasOwn(EMPLOYMENT_CATEGORY, text) ? EMPLOYMENT_CATEGORY[text as keyof typeof EMPLOYMENT_CATEGORY] : null;
}

export type EmploymentPlan = { kind: "none" } | { kind: "unknown"; text: string } | { kind: "change"; category: EmploymentCategory };

/**
 * ひも付いた社員の雇用区分の文字を変えたとき、職制ハブの雇用区分の行が要るか。
 * - 文字が同じ・空にした：要らない（空は「区分を言っていない」なので履歴を動かさない）
 * - 選択肢に無い値：unknown（保存を止める）
 * - 今の区分（current）と同じ区分：要らない（正社員 → 契約社員 など）
 * - 違う区分：change（適用日と一緒に 1 行足す）
 */
export function employmentChangePlan(before: string | null, after: string | null | undefined, current: EmploymentCategory): EmploymentPlan {
  if (after === undefined || after === before || after === null || after === "") return { kind: "none" };
  const category = employmentCategoryOrNull(after);
  if (category === null) return { kind: "unknown", text: after };
  return category === current ? { kind: "none" } : { kind: "change", category };
}

/**
 * 社員のひも付けを変えてよいか（だめなら理由）。アーカイブしていないメンバーからは外せない・付け替えられない
 * （メンバーに社員がいなくなるため）。アーカイブ済みのメンバーからは外せる。
 */
export function linkReleaseError(current: { name: string; archived: boolean } | null, next: number | null, currentId: number | null): string | null {
  if (currentId === null || next === currentId || current === null || current.archived) return null;
  return `${current.name} さんは職制ハブに在籍しているので、ひも付けは変えられません`;
}

/** メンバーを作ったときの社員（管理 → メンバー・CSV）。所属・部署は主な職制の名前。 */
export function newPersonForMember(
  member: { id: number; name: string; email: string | null; hireDate: string | null },
  shokuseiName: string | null,
): { name: string; email: string | null; emails: string[]; department: string | null; status: "ACTIVE"; joinDate: Date | null; memberId: number } {
  return {
    name: member.name,
    email: member.email,
    emails: member.email ? [member.email.toLowerCase()] : [],
    department: shokuseiName,
    status: "ACTIVE",
    joinDate: member.hireDate ? parseDate(member.hireDate) : null,
    memberId: member.id,
  };
}

/** DB の members_have_person（在籍中のメンバーに社員がいない）に当たったときの言い換え。当たっていなければ null。 */
export function memberPersonViolationMessage(err: unknown): string | null {
  const e = err as { code?: string; constraint?: string; cause?: { code?: string; constraint?: string } };
  const code = e.code ?? e.cause?.code;
  const constraint = e.constraint ?? e.cause?.constraint;
  return code === "23514" && constraint === "members_have_person"
    ? "職制ハブのメンバーには社員台帳の人がいつも 1 人ひも付きます。この変更ではひも付く人がいなくなるため保存できません"
    : null;
}

/**
 * 退職の手順で職制ハブのメンバーをアーカイブしたときの社員の変更（もう退職で退職日もあれば null）。
 * 退職日が空なら、案件の退職日 → 最終出勤日 → today の順で入れる。
 */
export function personLeftPatch(
  person: { status: "ACTIVE" | "LEFT"; leaveDate: Date | null },
  c: { leaveDate: Date | null; lastWorkDate: Date | null },
  today: Date,
): { status: "LEFT"; leaveDate: Date } | null {
  if (person.status === "LEFT" && person.leaveDate !== null) return null;
  return { status: "LEFT", leaveDate: person.leaveDate ?? c.leaveDate ?? c.lastWorkDate ?? today };
}

/**
 * CSV の入社日（hire_date）の確かめ。入社日の持ち主は入退社の社員なので、ひも付いた社員がいるメンバーには、
 * 空か社員の入社日と同じ値だけを通す（違えば理由）。joinOf はメンバー id → 社員の入社日（'YYYY-MM-DD' か null）。
 * 社員のいないメンバー（新しく作る人など）は通す（作るときの社員の入社日になる）。
 */
export function hireDateOwnerErrors(
  rows: readonly { label: string; memberId: number | null; hireDate: string | null }[],
  joinOf: ReadonlyMap<number, string | null>,
): string[] {
  const out: string[] = [];
  for (const r of rows) {
    if (!r.hireDate || r.memberId === null || !joinOf.has(r.memberId)) continue;
    const join = joinOf.get(r.memberId) ?? null;
    if (join !== r.hireDate) out.push(`${r.label}：入社日は入退社の社員のページで直します（社員の入社日は ${join ?? "未登録"}）`);
  }
  return out;
}
