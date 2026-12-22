"use server";
/**
 * 入社・退職の案件と手順。入口で requireOnoff（onoff.use）→ 入力検証 → 保存と変更履歴（同じトランザクション）。
 * 文言は ig-onoff と同じ。担当者は入退社を使えるメンバー（lib/onoff/task-queries の loadOnoffMembers）から選ぶ。
 */
import { redirect } from "next/navigation";
import { and, eq, inArray, isNull } from "drizzle-orm";
import { db, schema } from "@/db/client";
import type { HrCase, HrCaseKind, HrCaseStatus, HrTaskStatus } from "@/db/schema";
import * as v from "@/lib/validate";
import { addServiceCreateTasks, applyServiceAction, createCaseWithTasks, recalcDueDates, setCaseStatusTx, upsertPersonFromCase, type CaseInsert } from "@/lib/onoff/case-store";
import { CASE_KIND, CASE_STATUS, CASE_STATUSES, TASK_STATUSES, caseShokuseiToStore, hubTaskDoneError, taskStatusPatch } from "@/lib/onoff/cases";
import { INPUT_KEYS, JINJER_DEFAULTS, JINJER_FIELDS, isHubKey, type InputKey } from "@/lib/onoff/options";
import { computeDue, dueFromInput } from "@/lib/onoff/schedule";
import { writeAudit, type Q } from "@/lib/onoff/store";
import { linkedMemberOf, loadOnoffMembers } from "@/lib/onoff/task-queries";
import { onoffAction, requireOnoff, revalidateOnoff, toActionError, type ActionResult } from "../_lib/guard";
import { optDate } from "../_lib/input";
import { caseFields } from "./_lib/fields";

const C = schema.hrCases;
const T = schema.hrCaseTasks;
const SHORT = 100;
const NOTE_MAX = 2000;
const INPUT_KEY_LIST = Object.keys(INPUT_KEYS) as InputKey[];

// ── 読み方 ───────────────────────────────────────────────

/** 担当者（空 = 未定）。入退社を使えるメンバー（onoff.use）か、今の担当者だけ。 */
async function readAssignee(q: Q, fd: FormData, current: number | null = null): Promise<number | null> {
  const id = v.optionalInt(fd, "assigneeId", "担当者", { min: 1, max: 2_147_483_647 });
  if (id === null || id === current) return id;
  const ok = (await loadOnoffMembers(q)).some((m) => m.id === id);
  if (!ok) throw new v.ValidationError("担当者は入退社を使えるメンバーから選んでください");
  return id;
}

async function lockCase(q: Q, id: number): Promise<HrCase> {
  const [c] = await q.select().from(C).where(eq(C.id, id)).for("update");
  if (!c) throw new v.ValidationError("案件が見つかりません");
  return c;
}

async function lockTask(q: Q, id: number) {
  const [row] = await q.select({ t: T, c: C }).from(T).innerJoin(C, eq(C.id, T.caseId)).where(eq(T.id, id)).for("update");
  if (!row) throw new v.ValidationError("手順が見つかりません");
  return row;
}

// ── 手順 ─────────────────────────────────────────────────

/** チェック（完了・未完了に戻す・対象外）。サービスの作成・削除の手順なら台帳も動かす。 */
export async function setTaskStatus(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  return onoffAction(async (actor) => {
    const id = v.id(fd, "id", "手順");
    const status = v.oneOf<HrTaskStatus>(fd, "status", "状態", TASK_STATUSES);
    await db.transaction(async (tx) => {
      const { t: before, c } = await lockTask(tx, id);
      if (before.status === status) return;
      if (status === "DONE" && isHubKey(before.inputKey)) {
        const err = hubTaskDoneError(before.inputKey, await linkedMemberOf(tx, c.personId));
        if (err) throw new v.ValidationError(err);
      }
      await tx.update(T).set(taskStatusPatch(status, actor.id, new Date())).where(eq(T.id, id));
      if ((before.status === "DONE") !== (status === "DONE")) await applyServiceAction(tx, actor, before, status === "DONE");
      await writeAudit(tx, actor, {
        entity: "task",
        entityId: id,
        personId: c.personId,
        serviceId: before.serviceId,
        action: status === "DONE" ? "完了" : status === "NA" ? "対象外" : "未完了に戻す",
        summary: `${c.name}：${before.title}`,
      });
    });
    return status === "DONE" ? "完了にしました" : status === "NA" ? "対象外にしました" : "未完了に戻しました";
  });
}

/** 担当者・期日・メモ。計算どおりの期日に戻したら「手で変更」を外す。 */
export async function updateTask(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  return onoffAction(async (actor) => {
    const id = v.id(fd, "id", "手順");
    const due = optDate(fd, "dueDate", "期日");
    const note = v.optionalText(fd, "note", "メモ", { max: NOTE_MAX });
    await db.transaction(async (tx) => {
      const { t, c } = await lockTask(tx, id);
      const assigneeId = await readAssignee(tx, fd, t.assigneeId);
      await tx.update(T).set({ assigneeId, note, ...dueFromInput(due, computeDue(t, c)) }).where(eq(T.id, id));
      await writeAudit(tx, actor, { entity: "task", entityId: id, personId: c.personId, serviceId: t.serviceId, action: "変更", summary: `${c.name}：${t.title}（担当者・期日・メモ）` });
    });
    return "保存しました";
  });
}

export async function resetTaskDue(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  return onoffAction(async (actor) => {
    const id = v.id(fd, "id", "手順");
    await db.transaction(async (tx) => {
      const { t, c } = await lockTask(tx, id);
      await tx.update(T).set({ dueDate: computeDue(t, c), dueOverridden: false }).where(eq(T.id, id));
      await writeAudit(tx, actor, { entity: "task", entityId: id, personId: c.personId, action: "期日", summary: `${c.name}：${t.title}（期日を自動計算に戻す）` });
    });
    return "期日を自動計算に戻しました";
  });
}

/** 案件に 1 件だけ手順を足す（ひな形にない臨時の作業）。 */
export async function addAdhocTask(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  return onoffAction(async (actor) => {
    const caseId = v.id(fd, "caseId", "案件");
    const title = v.text(fd, "title", "やること", { max: 200 });
    const teamId = v.id(fd, "teamId", "担当区分");
    const dueDate = optDate(fd, "dueDate", "期日");
    await db.transaction(async (tx) => {
      const c = await lockCase(tx, caseId);
      const [team] = await tx.select().from(schema.hrTeams).where(eq(schema.hrTeams.id, teamId));
      if (!team) throw new v.ValidationError("担当区分が見つかりません");
      const assigneeId = (await readAssignee(tx, fd)) ?? team.defaultAssigneeId;
      const [t] = await tx
        .insert(T)
        .values({ caseId, teamId, title, timing: "追加した手順", anchor: "NONE", dueDate, dueOverridden: true, assigneeId, sortOrder: 100_000 })
        .returning();
      await writeAudit(tx, actor, { entity: "task", entityId: t.id, personId: c.personId, action: "追加", summary: `${c.name}：${title}（この人だけの手順）` });
    });
    return "追加しました";
  });
}

/** この人だけの手順を消す（ひな形からの手順は消さずに対象外にする）。 */
export async function deleteAdhocTask(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  return onoffAction(async (actor) => {
    const id = v.id(fd, "id", "手順");
    await db.transaction(async (tx) => {
      const { t, c } = await lockTask(tx, id);
      if (t.templateId !== null) throw new v.ValidationError("ひな形からの手順は消せません。「この人は対象外にする」を使ってください");
      await tx.delete(T).where(and(eq(T.id, id), isNull(T.templateId)));
      await writeAudit(tx, actor, { entity: "task", entityId: id, personId: c.personId, action: "削除", summary: `${c.name}：${t.title}（この人だけの手順を削除）` });
    });
    return "削除しました";
  });
}

// ── 案件 ─────────────────────────────────────────────────

/**
 * 案件の職制の名前（null なら null）。選べるのはアーカイブしていない職制だけ（いまの値 keep はアーカイブ済みでも可）。
 * 無い・選べないときは ValidationError。
 */
async function caseShokuseiName(q: Q, shokuseiId: number | null, keep: number | null): Promise<string | null> {
  if (shokuseiId === null) return null;
  const S = schema.shokusei;
  const [k] = await q.select({ name: S.name, archivedAt: S.archivedAt }).from(S).where(eq(S.id, shokuseiId));
  if (!k || (k.archivedAt !== null && shokuseiId !== keep)) throw new v.ValidationError("職制が見つかりません");
  return k.name;
}

export async function createCase(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  const actor = await requireOnoff();
  let id: number;
  try {
    const kind = v.oneOf<HrCaseKind>(fd, "kind", "種別", ["JOIN", "LEAVE"]);
    const fields = await caseFields(fd, kind);
    // 退職は社員一覧から、入社は職制ハブにいる人（アーカイブしていないメンバーにひも付いた社員）から選べる
    const personId = v.optionalInt(fd, "personId", "社員", { min: 1, max: 2_147_483_647 });
    // 入社：作るアカウントを登録画面で選んだときはそれだけ（選ぶ欄が無いときはひな形の条件どおり）
    const chosenServiceIds = kind === "JOIN" && fd.get("servicesChosen") === "1" ? v.idList(fd, "serviceIds", "作るアカウント") : undefined;
    // 入社：職制ハブにいる人を選んでいないときだけ、選んだ職制を残す（選んだ人はメンバーの主な職制を使う）
    const shokuseiId = caseShokuseiToStore(kind, personId !== null, v.optionalInt(fd, "shokuseiId", "職制", { min: 1, max: 2_147_483_647 }));
    id = await db.transaction(async (tx) => {
      if (personId !== null) {
        const [p] = await tx
          .select({ id: schema.hrPeople.id, memberArchivedAt: schema.members.archivedAt, memberId: schema.members.id })
          .from(schema.hrPeople)
          .leftJoin(schema.members, eq(schema.members.id, schema.hrPeople.memberId))
          .where(eq(schema.hrPeople.id, personId));
        if (!p) throw new v.ValidationError("社員が見つかりません");
        if (kind === "JOIN" && (p.memberId === null || p.memberArchivedAt !== null)) throw new v.ValidationError("入社で選べるのは職制ハブにいる人だけです");
      }
      const shokuseiName = await caseShokuseiName(tx, shokuseiId, null);
      const data: CaseInsert = { kind, ...fields, personId, shokuseiId, jinjer: kind === "JOIN" ? JINJER_DEFAULTS : null, createdById: actor.id };
      const c = await createCaseWithTasks(tx, actor, data, { chosenServiceIds });
      await writeAudit(tx, actor, {
        entity: "case",
        entityId: c.id,
        personId: c.personId,
        action: "登録",
        summary: `${CASE_KIND[kind]}：${c.name}${shokuseiName ? `（職制：${shokuseiName}）` : ""}`,
      });
      return c.id;
    });
  } catch (err) {
    return toActionError(err);
  }
  revalidateOnoff();
  redirect(`/onoff/cases/${id}`);
}

export async function updateCase(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  return onoffAction(async (actor) => {
    const id = v.id(fd, "id", "案件");
    await db.transaction(async (tx) => {
      const before = await lockCase(tx, id);
      const fields = await caseFields(fd, before.kind, before);
      // 職制：入社で、職制ハブのメンバーにひも付いていない案件だけ直せる（送られてこなければそのまま）
      let shokusei: { shokuseiId: number | null } | Record<string, never> = {};
      let shokuseiNote = "";
      if (before.kind === "JOIN" && fd.has("shokuseiId")) {
        const linked = (await linkedMemberOf(tx, before.personId)) !== null;
        const next = caseShokuseiToStore(before.kind, linked, v.optionalInt(fd, "shokuseiId", "職制", { min: 1, max: 2_147_483_647 }));
        if (!linked && next !== before.shokuseiId) {
          const name = await caseShokuseiName(tx, next, before.shokuseiId);
          const prev = await caseShokuseiName(tx, before.shokuseiId, before.shokuseiId);
          shokusei = { shokuseiId: next };
          shokuseiNote = `・職制 ${prev ?? "なし"} → ${name ?? "なし"}`;
        }
      }
      const [c] = await tx.update(C).set({ ...fields, ...shokusei }).where(eq(C.id, id)).returning();
      await recalcDueDates(tx, c);
      await writeAudit(tx, actor, { entity: "case", entityId: id, personId: c.personId, action: "変更", summary: `${CASE_KIND[c.kind]}：${c.name}（基本情報${shokuseiNote}）` });
    });
    return "保存しました。手で変えていない期日は新しい基準日で計算し直しました（会社・雇用区分を変えても手順は増減しません。必要なら手順を追加・対象外にしてください）";
  });
}

/** 進行中・完了・中止。退職を完了にしたら社員を「退職」に（戻したら在籍に）。 */
export async function setCaseStatus(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  return onoffAction(async (actor) => {
    const id = v.id(fd, "id", "案件");
    const status = v.oneOf<HrCaseStatus>(fd, "status", "状態", CASE_STATUSES);
    await db.transaction(async (tx) => {
      await lockCase(tx, id);
      const c = await setCaseStatusTx(tx, actor, id, status);
      if (!c) throw new v.ValidationError("案件が見つかりません");
      await writeAudit(tx, actor, { entity: "case", entityId: id, personId: c.personId, action: CASE_STATUS[status], summary: `${CASE_KIND[c.kind]}：${c.name} を「${CASE_STATUS[status]}」に` });
    });
    return `「${CASE_STATUS[status]}」にしました`;
  });
}

/** 手順の中で入れる値（会社アドレス・Dialpad 個人番号・PC 管理番号）。送られてきた項目だけ直す。 */
export async function updateCaseInputs(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  return onoffAction(async (actor) => {
    const id = v.id(fd, "id", "案件");
    const data: Partial<Record<InputKey, string | null>> = {};
    for (const k of INPUT_KEY_LIST) if (fd.has(k)) data[k] = v.optionalText(fd, k, INPUT_KEYS[k], { max: k === "email" ? 1000 : SHORT });
    if (!Object.keys(data).length) throw new v.ValidationError("入力する項目がありません");
    await db.transaction(async (tx) => {
      await lockCase(tx, id);
      const [c] = await tx.update(C).set(data).where(eq(C.id, id)).returning();
      if (c.personId) await upsertPersonFromCase(tx, actor, c);
      await writeAudit(tx, actor, {
        entity: "case",
        entityId: id,
        personId: c.personId,
        action: "変更",
        summary: `${c.name}：${(Object.keys(data) as InputKey[]).map((k) => INPUT_KEYS[k]).join("・")}`,
      });
    });
    return "保存しました";
  });
}

export async function updateJinjer(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  return onoffAction(async (actor) => {
    const id = v.id(fd, "id", "案件");
    await db.transaction(async (tx) => {
      const before = await lockCase(tx, id);
      const current = before.jinjer && typeof before.jinjer === "object" && !Array.isArray(before.jinjer) ? (before.jinjer as Record<string, unknown>) : {};
      const jinjer: Record<string, string> = {};
      for (const f of JINJER_FIELDS) {
        const x = v.optionalText(fd, f.key, f.label, { max: 200 });
        if (x === null) continue;
        if (f.options && !f.options.includes(x) && !(Object.hasOwn(current, f.key) && current[f.key] === x)) throw new v.ValidationError(`${f.label}の値が正しくありません`);
        jinjer[f.key] = x;
      }
      await tx.update(C).set({ jinjer }).where(eq(C.id, id));
      await writeAudit(tx, actor, { entity: "case", entityId: id, personId: before.personId, action: "変更", summary: `${before.name}：Jinjer 登録項目` });
    });
    return "保存しました";
  });
}

/** 入社の案件に、あとから「〇〇のアカウントを作成する」手順を足す。 */
export async function addServiceTaskToCase(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  return onoffAction(async (actor) => {
    const id = v.id(fd, "id", "案件");
    const ids = v.idList(fd, "serviceIds", "サービス");
    if (!ids.length) throw new v.ValidationError("サービスを選んでください");
    const n = await db.transaction(async (tx) => {
      const c = await lockCase(tx, id);
      const n = await addServiceCreateTasks(tx, c, ids);
      if (n) {
        const names = await tx.select({ name: schema.hrServices.name }).from(schema.hrServices).where(inArray(schema.hrServices.id, ids));
        await writeAudit(tx, actor, { entity: "case", entityId: id, personId: c.personId, action: "手順を追加", summary: `${c.name}：作るアカウントを追加（${names.map((s) => s.name).join("・")}）` });
      }
      return n;
    });
    return n ? `${n} 件の手順を足しました` : "すでに手順があります（または入社時の手順を作らない設定のサービスです）";
  });
}
