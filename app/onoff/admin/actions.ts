"use server";
/**
 * 入退社の管理（onoff.admin）：手順ひな形・担当区分・現場フォームのリンク。入口で onoffAdminAction → 入力検証 → 保存と変更履歴（同じトランザクション）。
 * 担当区分のメンバー・既定の担当者に選べるのは onoff.use の人（管理者と「労務・総務」の印のある人）だけ。
 */
import { randomBytes } from "node:crypto";
import { count, eq, max } from "drizzle-orm";
import { db, schema } from "@/db/client";
import type { HrCaseKind } from "@/db/schema";
import * as v from "@/lib/validate";
import { addTemplateToActiveCases } from "@/lib/onoff/case-store";
import { COMPANIES, EMPLOYMENTS, HUB_KEY_KIND, HUB_KEYS, TEMPLATE_INPUT_KEYS, isHubKey } from "@/lib/onoff/options";
import { defaultTiming } from "@/lib/onoff/schedule";
import { loadOnoffMembers } from "@/lib/onoff/task-queries";
import { writeAudit, type Q } from "@/lib/onoff/store";
import { onoffAdminAction, type ActionResult } from "../_lib/guard";
import { textList } from "../_lib/input";

const TT = schema.hrTaskTemplates;
const TM = schema.hrTeams;
const ANCHORS = ["NONE", "JOIN_DATE", "LAST_DAY", "LEAVE_DATE"] as const;
const KINDS = ["JOIN", "LEAVE"] as const;
const LONG = 2000;
const SHORT = 200;

async function templateFields(q: Q, fd: FormData, kind: HrCaseKind) {
  const teamId = v.id(fd, "teamId", "担当区分");
  const [team] = await q.select({ id: TM.id }).from(TM).where(eq(TM.id, teamId));
  if (!team) throw new v.ValidationError("担当区分が見つかりません");
  const anchor = v.oneOf(fd, "anchor", "期日の起点", ANCHORS);
  const offsetDays = v.optionalInt(fd, "offsetDays", "日数", { min: -3650, max: 3650 }) ?? 0;
  const inputKey = v.optionalText(fd, "inputKey", "入力させる値", { max: 20 });
  if (inputKey !== null && !Object.hasOwn(TEMPLATE_INPUT_KEYS, inputKey)) throw new v.ValidationError("入力させる値が正しくありません");
  if (isHubKey(inputKey) && HUB_KEY_KIND[inputKey] !== kind) {
    throw new v.ValidationError(`「${HUB_KEYS[inputKey]}」は${HUB_KEY_KIND[inputKey] === "JOIN" ? "入社" : "退職"}の手順だけに使えます`);
  }
  return {
    teamId,
    anchor,
    offsetDays,
    businessDays: v.bool(fd, "businessDays"),
    timing: v.optionalText(fd, "timing", "表示するタイミング", { max: SHORT }) ?? defaultTiming(anchor, offsetDays),
    category: v.optionalText(fd, "category", "大項目", { max: SHORT }),
    title: v.text(fd, "title", "やること", { max: SHORT }),
    doneCondition: v.optionalText(fd, "doneCondition", "完了の条件", { max: SHORT }),
    employments: textList(fd, "employments", "対象の雇用区分", EMPLOYMENTS),
    companies: textList(fd, "companies", "対象の会社", COMPANIES),
    inputKey,
    note: v.optionalText(fd, "note", "補足", { max: LONG }),
    sortOrder: v.optionalInt(fd, "sortOrder", "並び順", { min: 0, max: 1_000_000 }),
  };
}

export async function createTemplate(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  return onoffAdminAction(async (actor) => {
    const kind: HrCaseKind = v.oneOf(fd, "kind", "種別", KINDS);
    const apply = v.bool(fd, "applyToActive");
    const added = await db.transaction(async (tx) => {
      const data = await templateFields(tx, fd, kind);
      let sortOrder = data.sortOrder;
      if (!sortOrder) {
        const [last] = await tx.select({ m: max(TT.sortOrder) }).from(TT).where(eq(TT.kind, kind));
        sortOrder = (last?.m ?? 0) + 10;
      }
      const [t] = await tx.insert(TT).values({ ...data, sortOrder, kind }).returning();
      const n = apply ? await addTemplateToActiveCases(tx, t) : 0;
      await writeAudit(tx, actor, { entity: "template", entityId: t.id, action: "追加", summary: `手順ひな形を追加：${t.title}${n ? `（進行中の ${n} 件にも追加）` : ""}` });
      return n;
    });
    return added ? `追加しました（進行中の ${added} 件にも追加）` : "追加しました";
  });
}

export async function updateTemplate(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  return onoffAdminAction(async (actor) => {
    const id = v.id(fd, "id", "手順ひな形");
    const apply = v.bool(fd, "applyToActive");
    const added = await db.transaction(async (tx) => {
      const [before] = await tx.select().from(TT).where(eq(TT.id, id)).for("update");
      if (!before) throw new v.ValidationError("手順ひな形が見つかりません");
      const data = await templateFields(tx, fd, before.kind);
      const [t] = await tx
        .update(TT)
        .set({ ...data, sortOrder: data.sortOrder ?? before.sortOrder, updatedAt: new Date() })
        .where(eq(TT.id, id))
        .returning();
      const n = apply && t.active ? await addTemplateToActiveCases(tx, t) : 0;
      await writeAudit(tx, actor, { entity: "template", entityId: id, action: "更新", summary: `手順ひな形を更新：${t.title}${n ? `（進行中の ${n} 件に追加）` : ""}` });
      return n;
    });
    return added ? `保存しました（まだ無かった進行中の ${added} 件に追加）` : "保存しました。新しく登録する案件から反映されます";
  });
}

export async function setTemplateActive(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  return onoffAdminAction(async (actor) => {
    const id = v.id(fd, "id", "手順ひな形");
    const active = v.bool(fd, "active");
    await db.transaction(async (tx) => {
      const [t] = await tx.update(TT).set({ active, updatedAt: new Date() }).where(eq(TT.id, id)).returning();
      if (!t) throw new v.ValidationError("手順ひな形が見つかりません");
      await writeAudit(tx, actor, { entity: "template", entityId: id, action: active ? "再開" : "停止", summary: `手順ひな形を${active ? "また使う" : "使わない"}：${t.title}` });
    });
    return active ? "また使う手順にしました" : "使わない手順にしました（進行中の人からは消えません）";
  });
}

/* ---------- 担当区分 ---------- */

const TEAM_KEY = /^[a-z][a-z0-9-]{0,29}$/;

async function onoffMemberIds(q: Q): Promise<Set<number>> {
  return new Set((await loadOnoffMembers(q)).map((m) => m.id));
}

function readTeam(fd: FormData) {
  const key = v.text(fd, "key", "キー", { max: 30 });
  if (!TEAM_KEY.test(key)) throw new v.ValidationError("キーは英小文字で始まる英小文字・数字・ハイフン（30 文字まで）にしてください");
  return {
    key,
    name: v.text(fd, "name", "名前", { max: 50 }),
    sortOrder: v.optionalInt(fd, "sortOrder", "並び順", { min: 0, max: 1_000_000 }) ?? 0,
  };
}

/** 既定の担当者・メンバー（onoff.use の人だけ。既に入っている人は外さずに残せる）。 */
async function readTeamPeople(q: Q, fd: FormData, current: { defaultAssigneeId: number | null; memberIds: number[] }) {
  const allowed = await onoffMemberIds(q);
  const memberIds = v.idList(fd, "memberIds", "メンバー");
  for (const id of memberIds) if (!allowed.has(id) && !current.memberIds.includes(id)) throw new v.ValidationError("メンバーに選べない人が含まれています");
  const defaultAssigneeId = v.optionalInt(fd, "defaultAssigneeId", "既定の担当者", { min: 1, max: 2_147_483_647 });
  if (defaultAssigneeId !== null && !allowed.has(defaultAssigneeId) && defaultAssigneeId !== current.defaultAssigneeId) {
    throw new v.ValidationError("既定の担当者に選べない人です");
  }
  return { memberIds, defaultAssigneeId };
}

export async function createTeam(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  return onoffAdminAction(async (actor) => {
    const data = readTeam(fd);
    await db.transaction(async (tx) => {
      const people = await readTeamPeople(tx, fd, { defaultAssigneeId: null, memberIds: [] });
      const [t] = await tx.insert(TM).values({ ...data, defaultAssigneeId: people.defaultAssigneeId }).returning();
      if (people.memberIds.length) await tx.insert(schema.hrTeamMembers).values(people.memberIds.map((memberId) => ({ memberId, teamId: t.id })));
      await writeAudit(tx, actor, { entity: "team", entityId: t.id, action: "追加", summary: `担当区分を追加：${t.name}` });
    });
    return "追加しました";
  });
}

export async function updateTeam(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  return onoffAdminAction(async (actor) => {
    const id = v.id(fd, "id", "担当区分");
    const data = readTeam(fd);
    await db.transaction(async (tx) => {
      const [before] = await tx.select().from(TM).where(eq(TM.id, id)).for("update");
      if (!before) throw new v.ValidationError("担当区分が見つかりません");
      const TMM = schema.hrTeamMembers;
      const current = (await tx.select({ m: TMM.memberId }).from(TMM).where(eq(TMM.teamId, id))).map((x) => x.m);
      const people = await readTeamPeople(tx, fd, { defaultAssigneeId: before.defaultAssigneeId, memberIds: current });
      await tx.update(TM).set({ ...data, defaultAssigneeId: people.defaultAssigneeId }).where(eq(TM.id, id));
      await tx.delete(TMM).where(eq(TMM.teamId, id));
      if (people.memberIds.length) await tx.insert(TMM).values(people.memberIds.map((memberId) => ({ memberId, teamId: id })));
      await writeAudit(tx, actor, { entity: "team", entityId: id, action: "更新", summary: `担当区分を更新：${data.name}（メンバー ${people.memberIds.length} 人）` });
    });
    return "保存しました";
  });
}

/** 担当区分の削除。手順ひな形・手順・サービスから使われていたら断る。 */
export async function deleteTeam(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  return onoffAdminAction(async (actor) => {
    const id = v.id(fd, "id", "担当区分");
    await db.transaction(async (tx) => {
      const [before] = await tx.select().from(TM).where(eq(TM.id, id)).for("update");
      if (!before) throw new v.ValidationError("担当区分が見つかりません");
      const [[a], [b], [c]] = await Promise.all([
        tx.select({ n: count() }).from(TT).where(eq(TT.teamId, id)),
        tx.select({ n: count() }).from(schema.hrCaseTasks).where(eq(schema.hrCaseTasks.teamId, id)),
        tx.select({ n: count() }).from(schema.hrServices).where(eq(schema.hrServices.teamId, id)),
      ]);
      if (a.n + b.n + c.n > 0) throw new v.ValidationError(`手順ひな形 ${a.n} 件・手順 ${b.n} 件・サービス ${c.n} 件で使われているので削除できません`);
      await tx.delete(TM).where(eq(TM.id, id));
      await writeAudit(tx, actor, { entity: "team", entityId: id, action: "削除", summary: `担当区分を削除：${before.name}` });
    });
    return "削除しました";
  });
}

/* ---------- 現場フォームのリンク ---------- */

export async function createIntakeLink(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  return onoffAdminAction(async (actor) => {
    const label = v.text(fd, "label", "名前", { max: 50 });
    await db.transaction(async (tx) => {
      const [l] = await tx.insert(schema.hrIntakeLinks).values({ label, token: randomBytes(18).toString("base64url") }).returning({ id: schema.hrIntakeLinks.id });
      await writeAudit(tx, actor, { entity: "intakeLink", entityId: l.id, action: "発行", summary: `現場フォームのリンクを発行：${label}` });
    });
    return "リンクを作りました";
  });
}

/** リンクを止める・また使う（消さない。届いた入社情報が消えるため）。 */
export async function setIntakeLinkActive(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  return onoffAdminAction(async (actor) => {
    const id = v.id(fd, "id", "リンク");
    const active = v.bool(fd, "active");
    await db.transaction(async (tx) => {
      const [l] = await tx.update(schema.hrIntakeLinks).set({ active }).where(eq(schema.hrIntakeLinks.id, id)).returning();
      if (!l) throw new v.ValidationError("リンクが見つかりません");
      await writeAudit(tx, actor, { entity: "intakeLink", entityId: id, action: active ? "再開" : "停止", summary: `現場フォームのリンクを${active ? "また使う" : "止める"}：${l.label}` });
    });
    return active ? "また使えるようにしました" : "止めました（このリンクからは送れません）";
  });
}
