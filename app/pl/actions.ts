"use server";
/**
 * 職制 PL の保存（Server Actions）。requireActor → assertCan → 入力検証の順。
 * - confirmPlan：今の見込みを「期初（計画）」として plan_snapshots に保存（pl.confirmPlan）。既にあれば overwrite=1 が無いと拒否
 * - createExpense：社外支出の登録（expense.create）
 */
import { revalidatePath } from "next/cache";
import { and, eq } from "drizzle-orm";
import { db, schema } from "@/db/client";
import type { ActionFormResult } from "@/components/ui";
import { assertCan } from "@/lib/authz";
import { monthlyPlanLines, PERIOD_MONTHS, periodMonths, planSnapshotFrom } from "@/lib/pl";
import { getShokuseiPl } from "@/lib/pl/queries";
import { requireActor } from "@/lib/session";
import * as v from "@/lib/validate";
import { EXPENSE_KINDS, EXPENSE_STATUSES } from "./_lib/labels";

async function run(fn: () => Promise<string>): Promise<ActionFormResult> {
  try {
    const message = await fn();
    revalidatePath("/pl");
    revalidatePath("/");
    return { ok: true, message };
  } catch (err) {
    if (err instanceof v.ValidationError) return { ok: false, error: err.message };
    const code = (err as { code?: string; cause?: { code?: string } }).code ?? (err as { cause?: { code?: string } }).cause?.code;
    if (code === "23505") return { ok: false, error: "ほかの人が先に確定しました。画面を更新してください" };
    if (code === "23503") return { ok: false, error: "参照先が見つかりません" };
    if (code === "23514") return { ok: false, error: "値の範囲が正しくありません" };
    throw err;
  }
}

async function periodOf(periodId: number) {
  const [p] = await db.select().from(schema.periods).where(eq(schema.periods.id, periodId));
  if (!p) throw new v.ValidationError("期が見つかりません");
  return p;
}

async function shokuseiExists(shokuseiId: number) {
  const [s] = await db.select({ id: schema.shokusei.id }).from(schema.shokusei).where(eq(schema.shokusei.id, shokuseiId));
  if (!s) throw new v.ValidationError("職制が見つかりません");
}

export async function confirmPlan(_prev: ActionFormResult, fd: FormData): Promise<ActionFormResult> {
  const actor = await requireActor();
  const shokuseiId = v.id(fd, "shokuseiId", "職制");
  assertCan(actor, "pl.confirmPlan", { shokuseiId });
  return run(async () => {
    await shokuseiExists(shokuseiId);
    const periodId = v.id(fd, "periodId", "期");
    const period = await periodOf(periodId);
    const overwrite = v.bool(fd, "overwrite");

    const result = await getShokuseiPl(shokuseiId, periodId);
    if (result.basis.missingSalary) {
      throw new v.ValidationError("この期は予算を今の人件費から出す設定ですが、この職制のメンバーに報酬が登録されていません。人のページか メンバー台帳の CSV で月収を入れてから確定してください");
    }
    const months = periodMonths(period.startDate, period.endDate);
    if (months.length !== PERIOD_MONTHS) throw new v.ValidationError("6 か月でない期は目標を月別に分けられません。期の日付を見直してください");
    const monthly = monthlyPlanLines(result.input, result, months);
    const data = planSnapshotFrom(
      result,
      months.map((month, i) => ({ month, lines: monthly[i] })),
    );
    const [existing] = await db
      .select({ id: schema.planSnapshots.id })
      .from(schema.planSnapshots)
      .where(and(eq(schema.planSnapshots.shokuseiId, shokuseiId), eq(schema.planSnapshots.periodId, periodId)));
    if (existing && !overwrite) throw new v.ValidationError("目標はもう確定しています。上書きするときは確認してから押してください");
    if (existing) {
      await db
        .update(schema.planSnapshots)
        .set({ data, createdBy: actor.id, createdAt: new Date() })
        .where(eq(schema.planSnapshots.id, existing.id));
      return "目標を上書きしました";
    }
    await db.insert(schema.planSnapshots).values({ shokuseiId, periodId, data, createdBy: actor.id });
    return "目標を確定しました";
  });
}

export async function createExpense(_prev: ActionFormResult, fd: FormData): Promise<ActionFormResult> {
  const actor = await requireActor();
  const shokuseiId = v.id(fd, "shokuseiId", "職制");
  assertCan(actor, "expense.create", { shokuseiId });
  return run(async () => {
    await shokuseiExists(shokuseiId);
    const periodId = v.id(fd, "periodId", "期");
    const period = await periodOf(periodId);
    const kind = v.oneOf(fd, "kind", "種類", EXPENSE_KINDS);
    const status = v.oneOf(fd, "status", "状態", EXPENSE_STATUSES);
    const amount = v.int(fd, "amount", "金額", { min: 1, max: 2_000_000_000 });
    const spentOn = v.isoDate(fd, "spentOn", "日付");
    if (spentOn < period.startDate || spentOn > period.endDate) {
      throw new v.ValidationError(`日付は期の中（${period.startDate}〜${period.endDate}）にしてください`);
    }
    let companyId = v.optionalInt(fd, "companyId", "会社", { min: 1 });
    const projectId = v.optionalInt(fd, "projectId", "仕事", { min: 1 });
    if (companyId !== null) {
      const [c] = await db.select({ id: schema.companies.id }).from(schema.companies).where(eq(schema.companies.id, companyId));
      if (!c) throw new v.ValidationError("会社が見つかりません");
    }
    if (projectId !== null) {
      const [p] = await db
        .select({ shokuseiId: schema.projects.shokuseiId, companyId: schema.projects.companyId })
        .from(schema.projects)
        .where(eq(schema.projects.id, projectId));
      if (!p || p.shokuseiId !== shokuseiId) throw new v.ValidationError("仕事はこの職制のものから選んでください");
      if (companyId !== null && p.companyId !== null && p.companyId !== companyId) {
        throw new v.ValidationError("会社と仕事の組み合わせが違います");
      }
      companyId = p.companyId ?? companyId;
    }
    const note = v.optionalText(fd, "note", "メモ", { max: 200 });
    await db.insert(schema.expenses).values({ shokuseiId, periodId, kind, status, amount, spentOn, companyId, projectId, note });
    return "社外支出を登録しました";
  });
}

// ─── 職制のツール（毎月）─────────────────────────────────────────────────────
// チームで共有するもの（チームプラン・サーバ・共有アカウントなど）の月額。その職制の社外支出に毎月入る（lib/pl/shokusei-tools.ts）。
// 入れられるのは社外支出を登録できる人（expense.create）。やめるときは 0 の行を足す。

const TOOL_NAME_MAX = 40;
const TOOL_AMOUNT_MAX = 10_000_000;

export async function addShokuseiTool(_prev: ActionFormResult, fd: FormData): Promise<ActionFormResult> {
  const actor = await requireActor();
  const shokuseiId = v.id(fd, "shokuseiId", "職制");
  assertCan(actor, "expense.create", { shokuseiId });
  return run(async () => {
    await shokuseiExists(shokuseiId);
    const name = v.text(fd, "name", "名前", { max: TOOL_NAME_MAX });
    const monthlyAmount = v.int(fd, "monthlyAmount", "月額", { min: 0, max: TOOL_AMOUNT_MAX });
    const effectiveOn = v.isoDate(fd, "effectiveOn", "適用日");
    const [dup] = await db
      .select({ id: schema.shokuseiTools.id })
      .from(schema.shokuseiTools)
      .where(and(eq(schema.shokuseiTools.shokuseiId, shokuseiId), eq(schema.shokuseiTools.name, name), eq(schema.shokuseiTools.effectiveOn, effectiveOn)));
    if (dup) throw new v.ValidationError("同じ名前・同じ適用日の行がすでにあります（その行を消してから入れ直してください）");
    await db.insert(schema.shokuseiTools).values({ shokuseiId, name, monthlyAmount, effectiveOn, createdBy: actor.id });
    return monthlyAmount === 0 ? `${name} を ${effectiveOn} でやめました` : "職制のツールを記録しました";
  });
}

/** 間違えて入れた行を消す。やめるときは消さずに 0 の行を足す（addShokuseiTool）。 */
export async function deleteShokuseiTool(_prev: ActionFormResult, fd: FormData): Promise<ActionFormResult> {
  const actor = await requireActor();
  const shokuseiId = v.id(fd, "shokuseiId", "職制");
  assertCan(actor, "expense.create", { shokuseiId });
  return run(async () => {
    const rowId = v.id(fd, "id", "id");
    const r = await db
      .delete(schema.shokuseiTools)
      .where(and(eq(schema.shokuseiTools.id, rowId), eq(schema.shokuseiTools.shokuseiId, shokuseiId)))
      .returning({ id: schema.shokuseiTools.id });
    if (r.length === 0) throw new v.ValidationError("職制のツールの行が見つかりません");
    return "職制のツールの行を消しました";
  });
}
