"use server";
/**
 * 管理 → タレント の保存：指標の定義と CSV 取り込み。
 * 入口で requireActor → lib/talent/access の canEditTalent（管理者として見ていて、AUTH_MODE が open でない）→ 入力検証。
 * 取り込みは全部入るか何も入らないか（検証で 1 行でも誤りがあれば書かない。書き込みも 1 トランザクション）。
 */
import { revalidatePath } from "next/cache";
import { eq, isNull } from "drizzle-orm";
import { db, schema } from "@/db/client";
import { talentGranularityEnum, talentUnitEnum, talentVisibilityEnum } from "@/db/schema";
import { requireActor } from "@/lib/session";
import * as v from "@/lib/validate";
import { assertTalent, canEditTalent } from "@/lib/talent/access";
import { CSV_KINDS, parseBasicCsv, parseMetricsCsv, type ImportContext } from "@/lib/talent/csv-import";
import type { ActionResult } from "./actions";

async function guard() {
  const actor = await requireActor();
  assertTalent(canEditTalent(actor));
  return actor;
}

export async function saveTalentMetric(_prev: ActionResult, fd: FormData): Promise<ActionResult> {
  await guard();
  try {
    const metricId = v.optionalInt(fd, "id", "id", { min: 1 });
    const common = {
      label: v.text(fd, "label", "表示名", { max: 60 }),
      visibility: v.oneOf(fd, "visibility", "見られる範囲", talentVisibilityEnum.enumValues),
      sortOrder: v.int(fd, "sortOrder", "並び順", { min: 0, max: 100000 }),
      comparePrevious: v.bool(fd, "comparePrevious"),
    };
    const archived = v.bool(fd, "archived");
    if (metricId) {
      // key・単位・区切りは作ったあと変えない（入っている値と CSV の意味が変わるため）
      const [cur] = await db.select().from(schema.talentMetrics).where(eq(schema.talentMetrics.id, metricId));
      if (!cur) throw new v.ValidationError("指標が見つかりません");
      const archivedAt = archived ? (cur.archivedAt ?? new Date()) : null;
      await db.update(schema.talentMetrics).set({ ...common, archivedAt }).where(eq(schema.talentMetrics.id, metricId));
    } else {
      const key = v.text(fd, "key", "キー", { max: 40 });
      if (!/^[a-z][a-z0-9_]*$/.test(key)) throw new v.ValidationError("キーは英小文字・数字・_ で、英小文字から始めてください（例: late_count）");
      await db.insert(schema.talentMetrics).values({
        ...common,
        key,
        unit: v.oneOf(fd, "unit", "単位", talentUnitEnum.enumValues),
        granularity: v.oneOf(fd, "granularity", "区切り", talentGranularityEnum.enumValues),
        archivedAt: archived ? new Date() : null,
      });
    }
    revalidatePath("/", "layout");
    return { ok: true, message: metricId ? "指標を保存しました" : "指標を追加しました" };
  } catch (err) {
    if (err instanceof v.ValidationError) return { ok: false, error: err.message };
    const code = (err as { code?: string; cause?: { code?: string } }).code ?? (err as { cause?: { code?: string } }).cause?.code;
    if (code === "23505") return { ok: false, error: "同じキーの指標がすでにあります" };
    throw err;
  }
}

export type ImportResultState = { ok: true; message: string } | { ok: false; errors: string[] } | null;

const MAX_CSV_BYTES = 1_000_000;

export async function importTalentCsv(_prev: ImportResultState, fd: FormData): Promise<ImportResultState> {
  const actor = await guard();
  const kind = fd.get("kind");
  if (typeof kind !== "string" || !(CSV_KINDS as readonly string[]).includes(kind)) return { ok: false, errors: ["種類を選んでください"] };

  let text = "";
  const file = fd.get("file");
  if (file instanceof File && file.size > 0) {
    if (file.size > MAX_CSV_BYTES) return { ok: false, errors: ["ファイルが大きすぎます（1MB まで）"] };
    text = await file.text();
  } else {
    const raw = fd.get("text");
    text = typeof raw === "string" ? raw : "";
  }
  if (text.length > MAX_CSV_BYTES) return { ok: false, errors: ["CSV が長すぎます（1MB まで）"] };
  if (text.trim() === "") return { ok: false, errors: ["CSV を貼り付けるか、ファイルを選んでください"] };

  const [members, metrics] = await Promise.all([
    db.select({ id: schema.members.id, email: schema.members.email }).from(schema.members).where(isNull(schema.members.archivedAt)),
    db.select().from(schema.talentMetrics),
  ]);
  const ctx: ImportContext = {
    members,
    metrics: metrics.map((m) => ({ id: m.id, key: m.key, unit: m.unit, granularity: m.granularity, archived: m.archivedAt !== null })),
  };

  if (kind === "metrics") {
    const r = parseMetricsCsv(text, ctx);
    if (!r.ok) return { ok: false, errors: r.errors };
    await db.transaction(async (tx) => {
      for (const row of r.rows) {
        await tx
          .insert(schema.talentMetricValues)
          .values({ ...row, enteredBy: actor.id })
          .onConflictDoUpdate({
            target: [schema.talentMetricValues.memberId, schema.talentMetricValues.metricId, schema.talentMetricValues.periodKey],
            set: { value: row.value, note: row.note, enteredBy: actor.id, updatedAt: new Date() },
          });
      }
    });
    revalidatePath("/", "layout");
    return { ok: true, message: `指標の値を ${r.rows.length} 行取り込みました（同じ人・指標・期間は上書き）` };
  }

  const r = parseBasicCsv(text, ctx);
  if (!r.ok) return { ok: false, errors: r.errors };
  const counts = { hire: 0, birth: 0, mbti: 0, grade: 0, salary: 0 };
  await db.transaction(async (tx) => {
    for (const row of r.rows) {
      if (row.hireDate) {
        await tx.update(schema.members).set({ hireDate: row.hireDate }).where(eq(schema.members.id, row.memberId));
        counts.hire++;
      }
      if (row.birthDate) {
        await tx.update(schema.members).set({ birthDate: row.birthDate }).where(eq(schema.members.id, row.memberId));
        counts.birth++;
      }
      if (row.mbti) {
        await tx.update(schema.members).set({ mbti: row.mbti }).where(eq(schema.members.id, row.memberId));
        counts.mbti++;
      }
      if (row.grade) {
        await tx
          .insert(schema.gradeChanges)
          .values({ memberId: row.memberId, grade: row.grade.grade, effectiveOn: row.grade.effectiveOn, createdBy: actor.id })
          .onConflictDoUpdate({
            target: [schema.gradeChanges.memberId, schema.gradeChanges.effectiveOn],
            set: { grade: row.grade.grade },
          });
        counts.grade++;
      }
      if (row.salary) {
        await tx
          .insert(schema.compensationRecords)
          .values({
            memberId: row.memberId,
            monthlySalary: row.salary.monthly,
            annualSalary: row.salary.annual,
            effectiveOn: row.salary.effectiveOn,
            createdBy: actor.id,
          })
          .onConflictDoUpdate({
            target: [schema.compensationRecords.memberId, schema.compensationRecords.effectiveOn],
            set: { monthlySalary: row.salary.monthly, annualSalary: row.salary.annual },
          });
        counts.salary++;
      }
    }
  });
  revalidatePath("/", "layout");
  return {
    ok: true,
    message: `${r.rows.length} 行を取り込みました（入社日 ${counts.hire}・生年月日 ${counts.birth}・MBTI ${counts.mbti}・グレード ${counts.grade}・報酬 ${counts.salary}。同じ人・同じ適用日は上書き）`,
  };
}
