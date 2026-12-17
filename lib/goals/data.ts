/**
 * 目標シートの読み書き（サーバ専用）。権限は呼ぶ側が lib/goals/access で確かめ、保存（saveGoalSheetFor）と期の締め（setGoalPeriodClosed）はここでも確かめ直す。
 * 保存は「今の値に、書ける組（self / lead / mgmt）の項目だけを重ねる」。同じシートを本人と上長が同時に保存しても、
 * 行を押さえてから重ねるので、お互いの項目を消さない。書けるのは締めていない・始まった期だけ（lib/goals/periods.ts の goalPeriodEditable）。
 * 期の行を保存は共有で、締めは排他で押さえるので、締めと同時の保存が締めたあとに書かれることはない。
 */
import "server-only";
import { forbidden } from "next/navigation";
import { and, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { db, schema } from "@/db/client";
import { can, type Actor } from "@/lib/authz";
import { todayIso } from "@/lib/dates";
import { ValidationError } from "@/lib/validate";
import { loadMemberRefs } from "@/app/log/_lib/member-ref";
import { currentGrade } from "@/lib/talent/history";
import { loadGradeChanges } from "@/lib/talent/queries";
import { canViewR360 } from "@/lib/talent/access";
import { periodLabel } from "@/lib/talent/metrics";
import { canCloseGoalPeriod, goalAccess } from "./access";
import { directSupervisorOf, type DirectSupervisor } from "./eligibility";
import { editableGroups } from "./access-rules";
import { loadGoalLinkChoices } from "./link-data";
import { rejectedLinkRows } from "./links";
import { buildGoalOverviewRows, type GoalOverviewRow } from "./overview";
import { chooseGoalPeriod, goalPeriodEditable, selectableGoalPeriods, type GoalPeriod, type GoalPeriodChoice } from "./periods";
import { valueOverrideError } from "./score";
import { createDefaultGoalSheet, mergeGoalSheet, normalizeGoalSheet, type GoalSheetData } from "./sheet";
import { loadAutoValueScores } from "./value-score";

export type { GoalPeriod } from "./periods";

const periodColumns = {
  id: schema.periods.id,
  code: schema.periods.code,
  label: schema.periods.label,
  startDate: schema.periods.startDate,
  endDate: schema.periods.endDate,
  isCurrent: schema.periods.isCurrent,
  closedCode: schema.goalPeriodClosures.periodCode,
};

type PeriodWithClosure = Omit<GoalPeriod, "closed"> & { closedCode: string | null };
const toGoalPeriod = ({ closedCode, ...p }: PeriodWithClosure): GoalPeriod => ({ ...p, closed: closedCode !== null });

/** 全部の期（締めたかどうか付き）。 */
async function loadAllGoalPeriods(): Promise<GoalPeriod[]> {
  const rows = await db
    .select(periodColumns)
    .from(schema.periods)
    .leftJoin(schema.goalPeriodClosures, eq(schema.goalPeriodClosures.periodCode, schema.periods.code))
    .orderBy(desc(schema.periods.startDate));
  return rows.map(toGoalPeriod);
}

/** 今の期（periods.is_current）。無ければ null。 */
export async function getCurrentGoalPeriod(): Promise<GoalPeriod | null> {
  const [p] = await db
    .select(periodColumns)
    .from(schema.periods)
    .leftJoin(schema.goalPeriodClosures, eq(schema.goalPeriodClosures.periodCode, schema.periods.code))
    .where(eq(schema.periods.isCurrent, true))
    .limit(1);
  return p ? toGoalPeriod(p) : null;
}

/** 選べる期（始まった期・シートがある期・今の期。新しい順）。 */
export async function loadGoalPeriods(today: string = todayIso()): Promise<GoalPeriod[]> {
  const [all, withSheets] = await Promise.all([
    loadAllGoalPeriods(),
    db.selectDistinct({ code: schema.goalSheets.periodCode }).from(schema.goalSheets),
  ]);
  return selectableGoalPeriods(all, new Set(withSheets.map((r) => r.code)), today);
}

/** ?period= から期を決める（lib/goals/periods.ts の chooseGoalPeriod）。periods = 選べる期。 */
export async function resolveGoalPeriod(raw: string | readonly string[] | null | undefined): Promise<{ periods: GoalPeriod[]; choice: GoalPeriodChoice }> {
  const periods = await loadGoalPeriods();
  return { periods, choice: chooseGoalPeriod(raw, periods) };
}

/** 期のコードの表示名：periods にあればその label、無ければコードから（'2027H1' → '2027 上期'）。 */
export async function goalPeriodLabel(code: string): Promise<string> {
  const [row] = await db.select({ label: schema.periods.label }).from(schema.periods).where(eq(schema.periods.code, code)).limit(1);
  return row?.label ?? periodLabel(code);
}

/**
 * 直属上司（lib/goals/eligibility.ts の directSupervisorOf）。members.lead_member_id の今の値だけを見る。
 * 上長の登録が無い・上長がアーカイブ済みなら null（不在）。渡した id はどれも Map に入る（メンバーが無ければ不在）。
 */
export async function loadDirectSupervisors(memberIds: readonly number[]): Promise<Map<number, DirectSupervisor>> {
  const out = new Map<number, DirectSupervisor>(memberIds.map((id) => [id, null]));
  if (memberIds.length === 0) return out;
  const lead = alias(schema.members, "lead");
  const rows = await db
    .select({ id: schema.members.id, leadId: lead.id, leadName: lead.name, leadArchivedAt: lead.archivedAt })
    .from(schema.members)
    .leftJoin(lead, eq(lead.id, schema.members.leadMemberId))
    .where(inArray(schema.members.id, [...memberIds]));
  for (const r of rows) {
    out.set(r.id, directSupervisorOf(r.leadId !== null && r.leadName !== null ? { id: r.leadId, name: r.leadName, archived: r.leadArchivedAt !== null } : null));
  }
  return out;
}

export type StoredGoalSheet = { data: GoalSheetData; updatedAt: Date; updatedByName: string | null };

/** その人のその期のシート。無ければ null（未記入）。data は正規化して返す。 */
export async function loadGoalSheet(memberId: number, periodCode: string): Promise<StoredGoalSheet | null> {
  const [row] = await db
    .select({ data: schema.goalSheets.data, updatedAt: schema.goalSheets.updatedAt, updatedByName: schema.members.name })
    .from(schema.goalSheets)
    .leftJoin(schema.members, eq(schema.members.id, schema.goalSheets.updatedBy))
    .where(and(eq(schema.goalSheets.memberId, memberId), eq(schema.goalSheets.periodCode, periodCode)))
    .limit(1);
  if (!row) return null;
  return { data: normalizeGoalSheet(row.data).data, updatedAt: row.updatedAt, updatedByName: row.updatedByName };
}

/** 入力 JSON の上限（文字数）。全項目を上限まで書いても収まる大きさ。 */
const RAW_MAX = 200_000;

/**
 * 保存の中身（Server Action からも、確認用のスクリプトからも呼ぶ）。
 * 1. 対象が在籍中か・期が書ける期か（締めていない・始まった）  2. 書ける組を lib/goals/access で決め（無ければ 403）
 * 3. 入力を正規化（知らないキー・型違い・長すぎる文字があれば保存しない）
 * 4. 行を押さえ、今の値に書ける組の項目だけを重ねて、もう一度正規化して保存
 * 5. 本人の欄を書くとき：SMART 目標のつなぐ先が本人の選べるもの（lib/goals/links.ts）か確かめる。
 *    選べないものを新しく付けていれば保存しない。今の値と同じもの（あとで選べなくなったもの）はそのまま残す
 * 6. ① VALUE評価を直した値と理由（経営評価の組）は、そろっていなければ保存しない（valueOverrideError）。
 *    その人の 360度評価を見られない人の送った値は使わない（画面には出していないので、今の値のまま残す）
 */
export async function saveGoalSheetFor(actor: Actor, memberId: number, periodCode: string, raw: string): Promise<void> {
  const [subject] = await loadMemberRefs([memberId]);
  if (!subject || subject.archived) throw new ValidationError("メンバーが見つかりません");
  const access = goalAccess(actor, subject.ref);
  if (!access.view) forbidden();
  const allowed = editableGroups(access);
  if (allowed.size === 0) forbidden();

  const period = (await loadAllGoalPeriods()).find((p) => p.code === periodCode);
  if (!period) throw new ValidationError("期が見つかりません。ページを開き直してください");
  assertGoalPeriodEditable(period);

  if (raw.length > RAW_MAX) throw new ValidationError("入力が大きすぎます");
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new ValidationError("入力の形が正しくありません");
  }
  const incoming = normalizeGoalSheet(parsed);
  if (incoming.issues.length > 0) throw new ValidationError("入力の形が正しくありません（長すぎる項目や選べない値があります）");
  // つなぐ先を書くのは本人の欄だけ（editSelf = 本人）。選べるものは本人の役割・職制・プロジェクトで決まる
  const linkChoices = allowed.has("self") ? await loadGoalLinkChoices(memberId, period.startDate) : null;
  const r360Visible = canViewR360(actor, subject.ref);

  await db.transaction(async (tx) => {
    // 期の行を共有で押さえてから、締めていないかを確かめ直す（締めは排他で押さえるので、ここと同時には走らない）
    await tx.select({ id: schema.periods.id }).from(schema.periods).where(eq(schema.periods.code, periodCode)).for("share");
    const [closure] = await tx
      .select({ code: schema.goalPeriodClosures.periodCode })
      .from(schema.goalPeriodClosures)
      .where(eq(schema.goalPeriodClosures.periodCode, periodCode));
    assertGoalPeriodEditable({ ...period, closed: closure !== undefined });
    // 行が無ければ初期値で作ってから押さえる（同時に保存しても片方の項目を消さない）
    await tx
      .insert(schema.goalSheets)
      .values({ memberId, periodCode, data: createDefaultGoalSheet(), updatedBy: actor.id })
      .onConflictDoNothing({ target: [schema.goalSheets.memberId, schema.goalSheets.periodCode] });
    const [row] = await tx
      .select({ id: schema.goalSheets.id, data: schema.goalSheets.data })
      .from(schema.goalSheets)
      .where(and(eq(schema.goalSheets.memberId, memberId), eq(schema.goalSheets.periodCode, periodCode)))
      .for("update");
    const stored = normalizeGoalSheet(row.data).data;
    if (linkChoices) {
      const rejected = rejectedLinkRows(
        incoming.data.personal.smartGoals.map((g) => g.link),
        stored.personal.smartGoals.map((g) => g.link),
        linkChoices,
      );
      if (rejected.length > 0) throw new ValidationError(`目標 ${rejected.map((i) => i + 1).join("・")} のつなぐ先は選べません。選び直してください`);
    }
    if (!r360Visible) {
      incoming.data.promotion.valueOverride = stored.promotion.valueOverride;
      incoming.data.promotion.valueOverrideNote = stored.promotion.valueOverrideNote;
    }
    const merged = normalizeGoalSheet(mergeGoalSheet(stored, incoming.data, allowed)).data;
    const overrideError = valueOverrideError(merged.promotion);
    if (overrideError) throw new ValidationError(overrideError);
    await tx
      .update(schema.goalSheets)
      .set({ data: merged, updatedBy: actor.id, updatedAt: sql`now()` })
      .where(eq(schema.goalSheets.id, row.id));
  });
}

function assertGoalPeriodEditable(period: Pick<GoalPeriod, "closed" | "startDate">): void {
  if (period.closed) throw new ValidationError("この期は締めたので書けません");
  if (!goalPeriodEditable(period, todayIso())) throw new ValidationError("この期はまだ始まっていません");
}

/**
 * 期を締める（closed = true）・締めを外す（false）。管理者として見ている管理者だけ（goal.closePeriod。ここでも確かめ直す）。
 * 期の行を排他で押さえるので、同じ期のシートの保存とは順に走る。もう締めた期を締める・締めていない期を外すのは何もしない。
 */
export async function setGoalPeriodClosed(actor: Actor, periodCode: string, closed: boolean): Promise<void> {
  if (!canCloseGoalPeriod(actor)) forbidden();
  const period = (await loadGoalPeriods()).find((p) => p.code === periodCode);
  if (!period) throw new ValidationError("期が見つかりません。ページを開き直してください");
  await db.transaction(async (tx) => {
    await tx.select({ id: schema.periods.id }).from(schema.periods).where(eq(schema.periods.code, periodCode)).for("update");
    if (closed) {
      await tx.insert(schema.goalPeriodClosures).values({ periodCode, closedBy: actor.id }).onConflictDoNothing({ target: schema.goalPeriodClosures.periodCode });
    } else {
      await tx.delete(schema.goalPeriodClosures).where(eq(schema.goalPeriodClosures.periodCode, periodCode));
    }
  });
}

/**
 * 上長会の一覧の行（画面と CSV で同じ）。見られる人（goal.view と出す範囲。在籍中だけ。オーナー本人は除く）を、
 * その期のシートから lib/goals/overview.ts の buildGoalOverviewRows で 1 行ずつにする。
 * グレードは talent.viewGrade、円は行ごとの talent.viewCompensation（goalAccess の compensation）、
 * 360度評価は行ごとの canViewR360 で出し分ける（見られない人の分は読まない）。
 * 評価の対象（入社日）と直属上司（上長の登録）はシートと同じ値を使う（lib/goals/eligibility.ts）。
 */
export async function loadGoalOverview(actor: Actor, period: GoalPeriod): Promise<GoalOverviewRow[]> {
  const refs = await loadMemberRefs();
  const visible = refs
    .filter((m) => !m.archived && !(m.id === actor.id && actor.isOwner))
    .map((m) => ({ m, access: goalAccess(actor, m.ref) }))
    .filter((x) => x.access.view);
  if (visible.length === 0) return [];
  const ids = visible.map((x) => x.m.id);
  const r360Ids = new Set(visible.filter((x) => canViewR360(actor, x.m.ref)).map((x) => x.m.id));
  const [people, changes, sheetRows, autoScores, supervisors] = await Promise.all([
    db
      .select({
        id: schema.members.id,
        hireDate: schema.members.hireDate,
        shokuseiName: schema.shokusei.name,
        shokuseiOrder: schema.shokusei.sortOrder,
      })
      .from(schema.members)
      .leftJoin(schema.shokusei, eq(schema.shokusei.id, schema.members.primaryShokuseiId))
      .where(and(inArray(schema.members.id, ids), isNull(schema.members.archivedAt))),
    loadGradeChanges(ids),
    db
      .select({ memberId: schema.goalSheets.memberId, data: schema.goalSheets.data, updatedAt: schema.goalSheets.updatedAt })
      .from(schema.goalSheets)
      .where(and(eq(schema.goalSheets.periodCode, period.code), inArray(schema.goalSheets.memberId, ids))),
    loadAutoValueScores([...r360Ids], period.code),
    loadDirectSupervisors(ids),
  ]);
  const today = todayIso();
  const personOf = new Map(people.map((p) => [p.id, p]));
  return buildGoalOverviewRows(
    visible.flatMap(({ m, access }) => {
      const p = personOf.get(m.id);
      if (!p) return [];
      const gradeOk = can(actor, "talent.viewGrade", { memberId: m.id });
      return [
        {
          id: m.id,
          name: m.name,
          shokuseiName: p.shokuseiName,
          shokuseiOrder: p.shokuseiOrder,
          gradeVisible: gradeOk,
          grade: gradeOk ? currentGrade(changes.filter((c) => c.memberId === m.id), today) : null,
          hireDate: p.hireDate,
          // 評価の対象の判定にだけ使う（行には出さない）。グレード I は対象外
          gradeAtPeriodEnd: currentGrade(changes.filter((c) => c.memberId === m.id), period.endDate),
          supervisor: supervisors.get(m.id) ?? null,
          compensation: access.compensation,
          valueScore: r360Ids.has(m.id) ? { visible: true as const, auto: autoScores.get(m.id) ?? null } : { visible: false as const },
        },
      ];
    }),
    new Map(sheetRows.map((r) => [r.memberId, { data: normalizeGoalSheet(r.data).data, updatedAt: r.updatedAt }])),
    period,
  );
}
