"use server";
/**
 * 入退社の手順から職制ハブを動かす（onoff.registerMember）。
 * - 「職制ハブに登録する」（input_key=hubMember、入社）：基本のメンバーを作り（lib/members/hub-member.ts）、社員台帳にひも付け、手順を完了にする。
 *   雇用区分の履歴も 1 行入れる（適用日＝案件の入社日、無ければ今日。区分は案件の雇用区分から。lib/onoff/options.ts の hubEmploymentRow）
 *   名前・メールはメンバーの値に、メンバーの入社日は社員の入社日にそろえる（lib/members/member-person.ts の syncMemberPair）
 * - 「職制ハブのメンバーをアーカイブする」（input_key=hubArchive、退職）：ひも付いたメンバーをアーカイブし、社員を退職に（退職日が空なら入れる）、手順を完了にする
 * どちらも変更履歴まで 1 トランザクション。役割・管理者・代表・タレントの値は扱わない（管理 → メンバー）。
 */
import { revalidatePath } from "next/cache";
import { eq } from "drizzle-orm";
import { db, schema } from "@/db/client";
import { assertCan } from "@/lib/authz";
import { todayIso } from "@/lib/dates";
import { EMPLOYMENT_CATEGORY_LABEL, STAFF_PAY_BASIS_LABEL } from "@/lib/master-labels";
import { readStaffPay } from "@/lib/members/staff-pay";
import { insertEmploymentChange } from "@/lib/members/employment";
import { archiveMemberFromOnoff, createHubMember } from "@/lib/members/hub-member";
import { hubEmploymentRow } from "@/lib/onoff/options";
import { syncMemberPair } from "@/lib/members/member-person";
import { todayJst } from "@/lib/onoff/dates";
import { personLeftPatch } from "@/lib/onoff/person-owner";
import { taskStatusPatch } from "@/lib/onoff/cases";
import { writeAudit, type Q } from "@/lib/onoff/store";
import { requireActor } from "@/lib/session";
import * as v from "@/lib/validate";
import { applyGlobalOrder } from "../../admin/_lib/sorting";
import { toActionError, type ActionResult } from "../_lib/guard";

const T = schema.hrCaseTasks;
const C = schema.hrCases;
const P = schema.hrPeople;

async function lockHubTask(q: Q, id: number, key: "hubMember" | "hubArchive") {
  const [row] = await q.select({ t: T, c: C }).from(T).innerJoin(C, eq(C.id, T.caseId)).where(eq(T.id, id)).for("update");
  if (!row || row.t.inputKey !== key) throw new v.ValidationError("手順が見つかりません");
  if (row.c.kind !== (key === "hubMember" ? "JOIN" : "LEAVE")) throw new v.ValidationError("この手順は使えません");
  if (!row.c.personId) throw new v.ValidationError("社員台帳にまだ載っていません");
  const [person] = await q.select().from(P).where(eq(P.id, row.c.personId)).for("update");
  if (!person) throw new v.ValidationError("社員が見つかりません");
  return { ...row, person };
}

/** メンバー一覧・サイドバー・入退社の画面をまとめて作り直す。 */
function revalidateAll() {
  revalidatePath("/", "layout");
}

export async function registerHubMember(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  const actor = await requireActor();
  assertCan(actor, "onoff.registerMember", null);
  let name: string;
  try {
    const id = v.id(fd, "id", "手順");
    const input = {
      name: v.text(fd, "name", "名前", { max: 40 }),
      email: v.text(fd, "email", "メール", { max: 200 }).toLowerCase(),
      hireDate: v.optionalText(fd, "hireDate", "入社日", { max: 10 }) === null ? null : v.isoDate(fd, "hireDate", "入社日"),
      primaryShokuseiId: v.id(fd, "primaryShokuseiId", "主な職制"),
      leadMemberId: v.optionalInt(fd, "leadMemberId", "上長", { min: 1, max: 2_147_483_647 }),
    };
    name = await db.transaction(async (tx) => {
      const { t, c, person } = await lockHubTask(tx, id, "hubMember");
      if (person.memberId) throw new v.ValidationError("すでに職制ハブのメンバーにひも付いています");
      // 雇用区分は作る前に決める（選択肢に無い古い値なら止める）
      const employment = hubEmploymentRow(c, todayIso());
      // 社員以外は時給か月額が要る（主な職制の PL の社員以外の人件費に自動で入る。lib/pl/staff-pay.ts）。適用日は雇用区分と同じ
      const pay = employment.category === "employee" ? null : readStaffPay(fd, { min: 1 });
      const m = await createHubMember(tx, input);
      await insertEmploymentChange(tx, { memberId: m.id, ...employment, createdBy: actor.id });
      if (pay) await tx.insert(schema.staffPays).values({ memberId: m.id, effectiveOn: employment.effectiveOn, ...pay, note: employment.note, createdBy: actor.id });
      await tx.update(P).set({ memberId: m.id, updatedAt: new Date() }).where(eq(P.id, person.id));
      // 名前・メールはメンバーの値に、メンバーの入社日は社員の入社日にそろえる
      await syncMemberPair(tx, m.id);
      await tx.update(T).set(taskStatusPatch("DONE", actor.id, new Date())).where(eq(T.id, t.id));
      await writeAudit(tx, actor, { entity: "person", entityId: person.id, personId: person.id, action: "職制ハブに登録", summary: `${c.name}：職制ハブのメンバー「${input.name}」（${input.email}、${EMPLOYMENT_CATEGORY_LABEL[employment.category]}${pay ? `・${STAFF_PAY_BASIS_LABEL[pay.basis]} ${pay.amount.toLocaleString("ja-JP")} 円` : ""}）を作成してひも付け` });
      await writeAudit(tx, actor, { entity: "task", entityId: t.id, personId: person.id, action: "完了", summary: `${c.name}：${t.title}` });
      return input.name;
    });
  } catch (err) {
    return toActionError(err);
  }
  await applyGlobalOrder("members");
  revalidateAll();
  return { ok: true, message: `${name} さんを職制ハブに登録しました` };
}

export async function archiveHubMember(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  const actor = await requireActor();
  assertCan(actor, "onoff.registerMember", null);
  try {
    const id = v.id(fd, "id", "手順");
    const message = await db.transaction(async (tx) => {
      const { t, c, person } = await lockHubTask(tx, id, "hubArchive");
      if (!person.memberId) throw new v.ValidationError("職制ハブにひも付いたメンバーがいません。不要なら対象外にしてください");
      const r = await archiveMemberFromOnoff(tx, person.memberId);
      if (t.status !== "DONE") await tx.update(T).set(taskStatusPatch("DONE", actor.id, new Date())).where(eq(T.id, t.id));
      if (r.changed) {
        await writeAudit(tx, actor, { entity: "person", entityId: person.id, personId: person.id, action: "職制ハブでアーカイブ", summary: `${c.name}：職制ハブのメンバー「${r.name}」をアーカイブ` });
      }
      // 社員も退職に（退職日が空なら案件の退職日、無ければ最終出勤日、それも無ければ今日）
      const left = personLeftPatch(person, c, todayJst());
      if (left) {
        await tx.update(P).set(left).where(eq(P.id, person.id));
        await writeAudit(tx, actor, { entity: "person", entityId: person.id, personId: person.id, action: "変更", summary: `${person.name}：在籍状況を「退職」に（職制ハブのメンバーをアーカイブ）` });
      }
      await writeAudit(tx, actor, { entity: "task", entityId: t.id, personId: person.id, action: "完了", summary: `${c.name}：${t.title}` });
      return r.changed ? `${r.name} さんを職制ハブでアーカイブしました` : `${r.name} さんはアーカイブ済みです。手順を完了にしました`;
    });
    revalidateAll();
    return { ok: true, message };
  } catch (err) {
    return toActionError(err);
  }
}
