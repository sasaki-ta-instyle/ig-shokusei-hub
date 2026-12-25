"use server";
/**
 * やったことログの保存・削除・承認（Server Actions）。
 * どの入口も requireActor → assertCan → 入力検証（lib/validate）の順に通す。
 * - 書けるのは自分の行だけ（log.write）。承認済みの行は編集・削除できない（WHERE approved_at is null）
 * - 職制長（log.selfApprove）は承認なし：書いた時点で本人の承認済みにし、自分で承認した行は直せる・消せる
 * - 承認は log.approve を 1 行ずつ判定し、1 行でも拒否なら全体を拒否する（fail-closed）。自分の行は承認できない
 */
import { owningShokuseiId, rowShokuseiId } from "@/lib/log/work-shokusei";
import { loadTaskRefs } from "@/app/p/_lib/data";
import { revalidatePath } from "next/cache";
import { and, eq, inArray, isNull, or, type SQL } from "drizzle-orm";
import { db, schema } from "@/db/client";
import type { ActionFormResult } from "@/components/ui";
import { assertCan, can, type Actor } from "@/lib/authz";
import { mondayOf } from "@/lib/dates";
import { overtimeError } from "@/lib/pl";
import { requireActor } from "@/lib/session";
import * as v from "@/lib/validate";
import { isHttpUrl } from "./_lib/deliverable";
import { loadMemberRefs } from "./_lib/member-ref";

function revalidate() {
  revalidatePath("/log");
  revalidatePath("/ledger");
  revalidatePath("/pl");
  revalidatePath("/");
}

async function run(fn: () => Promise<string>): Promise<ActionFormResult> {
  try {
    const message = await fn();
    revalidate();
    return { ok: true, message };
  } catch (err) {
    if (err instanceof v.ValidationError) return { ok: false, error: err.message };
    const code = (err as { code?: string; cause?: { code?: string } }).code ?? (err as { cause?: { code?: string } }).cause?.code;
    if (code === "23503") return { ok: false, error: "選んだ会社・仕事・タスクが見つかりません" };
    if (code === "23514") return { ok: false, error: "値の範囲が正しくありません" };
    throw err;
  }
}

/** フォームの値を検証して work_logs の列に。選択肢は DB と権限で確かめる。 */
async function parseLog(actor: Actor, fd: FormData) {
  const weekStart = v.isoDate(fd, "weekStart", "週");
  if (mondayOf(weekStart) !== weekStart) throw new v.ValidationError("週は月曜日の日付で指定してください");

  const chosenShokuseiId = v.id(fd, "shokuseiId", "職制");
  if (!actor.shokuseiIds.has(chosenShokuseiId)) throw new v.ValidationError("自分の職制（兼務を含む）から選んでください");

  let companyId = v.optionalInt(fd, "companyId", "会社", { min: 1 });
  const projectId = v.optionalInt(fd, "projectId", "仕事", { min: 1 });
  const taskId = v.optionalInt(fd, "taskId", "タスク", { min: 1 });

  if (companyId !== null) {
    const [c] = await db
      .select({ id: schema.companies.id })
      .from(schema.companies)
      .where(and(eq(schema.companies.id, companyId), isNull(schema.companies.archivedAt)));
    if (!c) throw new v.ValidationError("会社が見つかりません");
  }
  let projectShokuseiId: number | null = null;
  let taskReceiverShokuseiId: number | null = null;
  if (projectId !== null) {
    const [p] = await db
      .select({
        id: schema.projects.id,
        shokuseiId: schema.projects.shokuseiId,
        companyId: schema.projects.companyId,
        isPrivate: schema.projects.isPrivate,
        archivedAt: schema.projects.archivedAt,
      })
      .from(schema.projects)
      .where(eq(schema.projects.id, projectId));
    if (!p || p.archivedAt !== null) throw new v.ValidationError("仕事が見つかりません");
    const memberIds = (
      await db.select({ id: schema.projectMembers.memberId }).from(schema.projectMembers).where(eq(schema.projectMembers.projectId, p.id))
    ).map((m) => m.id);
    const refs = await loadTaskRefs([p.id]);
    const taskAssigneeIds = refs.assignees.get(p.id) ?? [];
    const orderReceiverShokuseiIds = (refs.receivers.get(p.id) ?? []).filter((sid) => sid !== p.shokuseiId);
    if (!can(actor, "project.view", { shokuseiId: p.shokuseiId, isPrivate: p.isPrivate, memberIds, taskAssigneeIds, orderReceiverShokuseiIds })) {
      throw new v.ValidationError("この仕事にはログを付けられません");
    }
    if (companyId !== null && p.companyId !== null && companyId !== p.companyId) {
      throw new v.ValidationError("会社と仕事の組み合わせが違います");
    }
    companyId = p.companyId ?? companyId; // 会社は仕事の会社を引き継ぐ
    projectShokuseiId = p.shokuseiId;
  }
  if (taskId !== null) {
    if (projectId === null) throw new v.ValidationError("タスクを選ぶときは仕事も選んでください");
    const [t] = await db
      .select({ projectId: schema.tasks.projectId, receiverShokuseiId: schema.tasks.receiverShokuseiId })
      .from(schema.tasks)
      .where(eq(schema.tasks.id, taskId));
    if (!t || t.projectId !== projectId) throw new v.ValidationError("タスクが選んだ仕事のものではありません");
    taskReceiverShokuseiId = t.receiverShokuseiId;
  }

  // 会社DB のタスク（任意）：会社DB とつながっている仮想プロジェクトの、その PJ ID のタスクだけ
  const sheetTaskNo = v.optionalText(fd, "sheetTaskNo", "会社DB のタスク", { max: 100 });
  if (sheetTaskNo !== null) {
    if (projectId === null) throw new v.ValidationError("会社DB のタスクを選ぶときは仕事も選んでください");
    const [hit] = await db
      .select({ id: schema.sheetTasks.id })
      .from(schema.sheetTasks)
      .innerJoin(
        schema.projects,
        and(
          eq(schema.projects.companyId, schema.sheetTasks.companyId),
          eq(schema.projects.sheetPjId, schema.sheetTasks.pjId),
          isNull(schema.projects.sheetUnlinkedAt),
        ),
      )
      .where(and(eq(schema.projects.id, projectId), eq(schema.sheetTasks.taskNo, sheetTaskNo)))
      .limit(1);
    if (!hit) throw new v.ValidationError("会社DB のタスクが選んだ仕事のものではありません");
  }

  // 行の職制は仕事・タスクの持ち主の職制に合わせる（兼務の人。lib/log/work-shokusei.ts）
  const shokuseiId = rowShokuseiId(
    chosenShokuseiId,
    projectShokuseiId === null ? null : owningShokuseiId(projectShokuseiId, taskReceiverShokuseiId),
    actor.shokuseiIds,
  );

  const hours = v.decimal(fd, "hours", "時間", { min: 0.5, max: 80, scale: 1 });
  if ((Number(hours) * 2) % 1 !== 0) throw new v.ValidationError("時間は 0.5 刻みで入力してください");
  // うち残業：空欄は 0。その行の時間以下・0.5 刻み（DB の check 制約と同じ決まりを先に言葉で返す）
  const overtimeHours =
    fd.get("overtimeHours") === null || String(fd.get("overtimeHours")).trim() === ""
      ? "0"
      : v.decimal(fd, "overtimeHours", "うち残業", { min: 0, max: 80, scale: 1 });
  const otError = overtimeError(Number(hours), Number(overtimeHours));
  if (otError) throw new v.ValidationError(otError);

  const description = v.text(fd, "description", "やったこと", { max: 200 });
  if (/[\r\n]/.test(description)) throw new v.ValidationError("やったことは 1 行で書いてください");

  let deliverableUrl: string | null = null;
  let noDeliverableReason: string | null = null;
  if (v.bool(fd, "noDeliverable")) {
    noDeliverableReason = v.text(fd, "deliverableReason", "成果物が無い理由", { max: 200 });
  } else {
    const url = v.optionalText(fd, "deliverableUrl", "成果物リンク", { max: 500 });
    if (url === null) throw new v.ValidationError("成果物リンクを入れるか、「リンクなし」にして理由を書いてください");
    if (!isHttpUrl(url)) throw new v.ValidationError("成果物リンクは http:// か https:// で始まる URL にしてください");
    deliverableUrl = url;
  }
  const resultNote = v.optionalText(fd, "resultNote", "結果の数字", { max: 200 });

  return { weekStart, shokuseiId, companyId, projectId, taskId, sheetTaskNo, hours, overtimeHours, description, deliverableUrl, noDeliverableReason, resultNote };
}

/** 自分が直せる行：未承認の行。職制長は、自分で承認した（＝承認なしで入れた）行も。 */
function ownEditable(actor: Actor, logId: number): SQL {
  const notLocked = can(actor, "log.selfApprove", { memberId: actor.id })
    ? or(isNull(schema.workLogs.approvedAt), eq(schema.workLogs.approvedBy, actor.id))!
    : isNull(schema.workLogs.approvedAt);
  return and(eq(schema.workLogs.id, logId), eq(schema.workLogs.memberId, actor.id), notLocked)!;
}

export async function saveLog(_prev: ActionFormResult, fd: FormData): Promise<ActionFormResult> {
  const actor = await requireActor();
  assertCan(actor, "log.write", { memberId: actor.id });
  return run(async () => {
    const logId = v.optionalInt(fd, "id", "id", { min: 1 });
    const values = await parseLog(actor, fd);
    // 職制長は承認なし：保存した時点で本人の承認済み（実績に入る）
    const approval = can(actor, "log.selfApprove", { memberId: actor.id }) ? { approvedBy: actor.id, approvedAt: new Date() } : {};
    if (logId !== null) {
      const r = await db
        .update(schema.workLogs)
        .set({ ...values, ...approval, updatedAt: new Date() })
        .where(ownEditable(actor, logId))
        .returning({ id: schema.workLogs.id });
      if (r.length === 0) throw new v.ValidationError("この行は編集できません（承認済みか、自分の行ではありません）");
      return "保存しました";
    }
    await db.insert(schema.workLogs).values({ ...values, ...approval, memberId: actor.id });
    return "追加しました";
  });
}

export async function deleteLog(_prev: ActionFormResult, fd: FormData): Promise<ActionFormResult> {
  const actor = await requireActor();
  assertCan(actor, "log.write", { memberId: actor.id });
  return run(async () => {
    const logId = v.id(fd, "id", "id");
    const r = await db
      .delete(schema.workLogs)
      .where(ownEditable(actor, logId))
      .returning({ id: schema.workLogs.id });
    if (r.length === 0) throw new v.ValidationError("この行は削除できません（承認済みか、自分の行ではありません）");
    return "削除しました";
  });
}

/** 選んだ行をまとめて承認する。 */
export async function approveLogs(_prev: ActionFormResult, fd: FormData): Promise<ActionFormResult> {
  const actor = await requireActor();
  return run(async () => {
    const ids = v.idList(fd, "ids", "承認する行");
    if (ids.length === 0) throw new v.ValidationError("承認する行を選んでください");
    if (ids.length > 500) throw new v.ValidationError("一度に承認できるのは 500 行までです");

    const logs = await db
      .select({
        id: schema.workLogs.id,
        memberId: schema.workLogs.memberId,
        shokuseiId: schema.workLogs.shokuseiId,
        approvedAt: schema.workLogs.approvedAt,
      })
      .from(schema.workLogs)
      .where(inArray(schema.workLogs.id, ids));
    if (logs.length !== ids.length) throw new v.ValidationError("見つからない行があります。画面を更新してください");
    if (logs.some((l) => l.approvedAt !== null)) throw new v.ValidationError("すでに承認済みの行が含まれています。画面を更新してください");
    if (logs.some((l) => l.memberId === actor.id)) throw new v.ValidationError("自分のログは承認できません");

    const refs = new Map((await loadMemberRefs([...new Set(logs.map((l) => l.memberId))])).map((m) => [m.id, m]));
    for (const l of logs) {
      const author = refs.get(l.memberId);
      if (!author) throw new v.ValidationError("ログを書いたメンバーが見つかりません");
      assertCan(actor, "log.approve", { logShokuseiId: l.shokuseiId, author: author.ref, authorPrimaryShokuseiId: author.primaryShokuseiId }); // 1 行でも権限外なら 403
    }

    const r = await db
      .update(schema.workLogs)
      .set({ approvedBy: actor.id, approvedAt: new Date(), updatedAt: new Date() })
      .where(and(inArray(schema.workLogs.id, ids), isNull(schema.workLogs.approvedAt)))
      .returning({ id: schema.workLogs.id });
    return `${r.length} 行を承認しました`;
  });
}
