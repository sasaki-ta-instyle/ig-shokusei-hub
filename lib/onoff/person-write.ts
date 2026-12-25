/**
 * 職制ハブのメンバーにひも付いた社員を変える前の確かめ（server only。決まりは lib/onoff/person-owner.ts）。
 * 社員の画面・社員 CSV・案件からの写しの書き込みは、ここを通してから hr_people を更新し、そのあと syncMemberPair で組をそろえる。
 * - 名前・メール（メンバーが持つ）：owned = "reject" なら変えようとすると止める、"keep" なら写さない（案件からの写し）
 * - 雇用区分の文字を変えて区分（社員・アルバイト・派遣・業務委託）が変わるときは、適用日と一緒に employment_changes を 1 行足す（無ければ止める）
 */
import "server-only";
import { and, eq } from "drizzle-orm";
import { schema } from "@/db/client";
import type { HrPerson } from "@/db/schema";
import { todayIso } from "@/lib/dates";
import { insertEmploymentChange } from "@/lib/members/employment";
import { employmentOn } from "@/lib/pl/wage";
import * as v from "@/lib/validate";
import { employmentCategoryOf } from "./options";
import { employmentChangePlan, memberOwnedChangeError } from "./person-owner";
import type { Q } from "./store";

export type PersonDraft = Partial<typeof schema.hrPeople.$inferInsert>;

export type LinkedPatchOptions = {
  owned: "reject" | "keep";
  /** 区分が変わるときの適用日（'YYYY-MM-DD'）。null なら missingEffectiveOn で止める。 */
  employmentEffectiveOn: string | null;
  missingEffectiveOn: string;
  /** 選択肢に無い雇用区分で止めるときに添える直し方。 */
  fix: string;
  /** 雇用区分の行の記録者。 */
  actorId: number | null;
};

/** 確かめたうえで、書いてよい patch を返す（ひも付いていない社員はそのまま）。 */
export async function guardLinkedPersonPatch(q: Q, before: HrPerson, patch: PersonDraft, opts: LinkedPatchOptions): Promise<PersonDraft> {
  if (before.memberId === null) return patch;
  const M = schema.members;
  const [member] = await q.select({ id: M.id, name: M.name, email: M.email }).from(M).where(eq(M.id, before.memberId)).for("update");
  if (!member) throw new v.ValidationError("ひも付いた職制ハブのメンバーが見つかりません");
  const out: PersonDraft = { ...patch };
  const ownedError = memberOwnedChangeError(member, { name: patch.name, email: patch.email });
  if (ownedError) {
    if (opts.owned === "reject") throw new v.ValidationError(ownedError);
    delete out.name;
    delete out.email;
  }
  const lower = member.email?.toLowerCase() ?? null;
  if (out.emails && lower && !out.emails.includes(lower)) out.emails = [lower, ...out.emails];

  const E = schema.employmentChanges;
  const rows = await q.select({ effectiveOn: E.effectiveOn, category: E.category }).from(E).where(eq(E.memberId, member.id));
  const plan = employmentChangePlan(before.employment, out.employment, employmentOn(rows, todayIso()));
  if (plan.kind === "unknown") employmentCategoryOf(plan.text, opts.fix); // 投げる
  if (plan.kind === "change") {
    const effectiveOn = opts.employmentEffectiveOn;
    if (!effectiveOn) throw new v.ValidationError(opts.missingEffectiveOn);
    if (opts.actorId === null) throw new v.ValidationError("雇用区分を記録する人が分かりません");
    const [dup] = await q.select({ id: E.id }).from(E).where(and(eq(E.memberId, member.id), eq(E.effectiveOn, effectiveOn)));
    if (dup) throw new v.ValidationError("その適用日の雇用区分の行がもうあります。右の「職制ハブの雇用区分」で直してください");
    await insertEmploymentChange(q, { memberId: member.id, effectiveOn, category: plan.category, note: `入退社の雇用区分（${out.employment}）`, createdBy: opts.actorId });
  }
  return out;
}
