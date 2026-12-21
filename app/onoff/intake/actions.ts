"use server";
/**
 * 入社情報の受付（現場フォームから届いたもの）。入口で requireOnoff（onoff.use）→ 入力検証 → 保存と変更履歴（同じトランザクション）。
 * 現場フォームのリンクの発行・停止は管理者（app/onoff/admin/teams/actions.ts）、送信はログインなし（app/onoff-form/actions.ts）。
 */
import { randomBytes } from "node:crypto";
import { redirect } from "next/navigation";
import { and, eq } from "drizzle-orm";
import { db, schema } from "@/db/client";
import * as v from "@/lib/validate";
import { createCaseWithTasks } from "@/lib/onoff/case-store";
import { EMPTY_INTAKE, intakeCaseNote, intakeDataOf, intakeJinjerGroup, intakeTaskAdjustments } from "@/lib/onoff/intake";
import { COMPANIES, EMPLOYMENTS, JINJER_DEFAULTS, JINJER_FIELDS } from "@/lib/onoff/options";
import { writeAudit, type Q } from "@/lib/onoff/store";
import { caseFields } from "../cases/_lib/fields";
import { onoffAction, requireOnoff, revalidateOnoff, toActionError, type ActionResult } from "../_lib/guard";
import { optDate } from "../_lib/input";

const I = schema.hrIntakeSubmissions;
const SHORT = 100;

async function lockSubmission(q: Q, id: number) {
  const [s] = await q.select().from(I).where(eq(I.id, id)).for("update");
  if (!s) throw new v.ValidationError("入社情報が見つかりません");
  return s;
}

/** 人事が「入社する方」だけ入れて、残りを現場に頼む（この人専用のリンクを作る）。 */
export async function requestIntake(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  const actor = await requireOnoff();
  let id: number;
  try {
    const name = v.text(fd, "name", "氏名", { max: SHORT });
    const joinDate = optDate(fd, "joinDate", "入社日");
    const company = v.oneOf(fd, "company", "所属会社", COMPANIES);
    const employment = v.oneOf(fd, "employment", "雇用形態", EMPLOYMENTS);
    if (!joinDate) throw new v.ValidationError("氏名・入社日・雇用形態・所属会社を入れてください");
    const data = {
      ...EMPTY_INTAKE,
      nameKana: v.optionalText(fd, "nameKana", "フリガナ", { max: SHORT }) ?? "",
      nameRoman: v.optionalText(fd, "nameRoman", "ローマ字", { max: SHORT }) ?? "",
      company,
      department: v.optionalText(fd, "department", "所属", { max: SHORT }) ?? "",
      employment,
    };
    id = await db.transaction(async (tx) => {
      const [sub] = await tx
        .insert(I)
        .values({ status: "REQUESTED", requestToken: randomBytes(18).toString("base64url"), requestedAt: new Date(), requestedBy: actor.name, submitterName: "", name, joinDate, data })
        .returning();
      await writeAudit(tx, actor, { entity: "intake", entityId: sub.id, action: "依頼", summary: `入社情報の入力を現場に依頼：${name}` });
      return sub.id;
    });
  } catch (err) {
    return toActionError(err);
  }
  revalidateOnoff();
  redirect(`/onoff/intake/${id}`);
}

/** 依頼を取り消す / 取り込まない（重複・テストなど）。 */
export async function dismissIntake(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  return onoffAction(async (actor) => {
    const id = v.id(fd, "id", "入社情報");
    const requested = await db.transaction(async (tx) => {
      const before = await lockSubmission(tx, id);
      if (before.status !== "NEW" && before.status !== "REQUESTED") throw new v.ValidationError("この入社情報は処理済みです");
      await tx.update(I).set({ status: "DISMISSED", handledAt: new Date(), handledById: actor.id }).where(eq(I.id, id));
      const req = before.status === "REQUESTED";
      await writeAudit(tx, actor, {
        entity: "intake",
        entityId: id,
        action: req ? "依頼取り消し" : "取り込まない",
        summary: `${req ? "入社情報の依頼を取り消し" : "入社情報を取り込まない扱いに"}：${before.name}`,
      });
      return req;
    });
    return requested ? "依頼を取り消しました" : "取り込まない扱いにしました";
  });
}

/** 取り込まない扱いにしたものを未処理に戻す。 */
export async function reopenIntake(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  return onoffAction(async (actor) => {
    const id = v.id(fd, "id", "入社情報");
    await db.transaction(async (tx) => {
      const before = await lockSubmission(tx, id);
      if (before.status !== "DISMISSED") throw new v.ValidationError("取り込まない扱いのものだけ戻せます");
      await tx.update(I).set({ status: "NEW", handledAt: null, handledById: null }).where(eq(I.id, id));
      await writeAudit(tx, actor, { entity: "intake", entityId: id, action: "未処理に戻す", summary: `入社情報を未処理に戻しました：${before.name}` });
    });
    return "未処理に戻しました";
  });
}

/** 受付した入社情報を、確かめて直した内容で入社の案件にする。OA 機器・名刺・Slack の希望は手順にも反映する。 */
export async function importIntake(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  const actor = await requireOnoff();
  let caseId: number;
  try {
    const id = v.id(fd, "id", "入社情報");
    const fields = await caseFields(fd, "JOIN");
    const serviceIds = v.idList(fd, "serviceIds", "作るアカウント");
    caseId = await db.transaction(async (tx) => {
      const sub = await lockSubmission(tx, id);
      if (sub.status === "IMPORTED") throw new v.ValidationError("取り込み済みです");
      if (sub.status !== "NEW" && sub.status !== "REQUESTED") throw new v.ValidationError("取り込まない扱いです。未処理に戻してから取り込んでください");
      const d = intakeDataOf(sub.data);
      const groups = JINJER_FIELDS.find((f) => f.key === "group")?.options ?? [];
      const c = await createCaseWithTasks(
        tx,
        actor,
        {
          kind: "JOIN",
          ...fields,
          note: [fields.note, intakeCaseNote(d, sub.submitterName)].filter(Boolean).join("\n\n"),
          jinjer: { ...JINJER_DEFAULTS, ...intakeJinjerGroup(d, groups) },
          intakeSubmittedAt: sub.status === "NEW" ? sub.submittedAt : null,
          intakeBy: sub.submitterName || null,
          intakeNote: d.note || null,
          createdById: actor.id,
        },
        { chosenServiceIds: serviceIds },
      );
      const T = schema.hrCaseTasks;
      for (const a of intakeTaskAdjustments(d)) await tx.update(T).set(a.patch).where(and(eq(T.caseId, c.id), eq(T.title, a.title)));
      await tx.update(I).set({ status: "IMPORTED", caseId: c.id, handledAt: new Date(), handledById: actor.id }).where(eq(I.id, id));
      await writeAudit(tx, actor, { entity: "case", entityId: c.id, personId: c.personId, action: "登録", summary: `入社：${c.name}（現場の入社情報から取り込み）` });
      await writeAudit(tx, actor, { entity: "intake", entityId: id, personId: c.personId, action: "取り込み", summary: `入社情報を取り込み：${sub.name} → 入社の案件` });
      return c.id;
    });
  } catch (err) {
    return toActionError(err);
  }
  revalidateOnoff();
  redirect(`/onoff/cases/${caseId}`);
}
