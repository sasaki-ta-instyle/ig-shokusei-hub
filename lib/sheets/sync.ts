/**
 * 会社DB の取り込み：会社のタスク表（スプレッドシート）→ sheet_projects / sheet_tasks（会社ごとに全件入れ替え）。
 * Google には TaskSheetSource（lib/sheets/google-sheets.ts）越しにだけ触れる。テストやローカルの確認ではフィクスチャを返す source を渡す。
 * 表の形（一覧 / ガントチャート）の見分けは lib/sheets/read-task-sheet.ts。
 *
 * - 入れ替えは 1 トランザクション（delete → insert → company_sheet_syncs）。何度流しても同じ結果
 * - fail-closed：取得の失敗・見出しが無い・プロジェクトが 0 件・書き込みの失敗のときは、写しに触れず
 *   company_sheet_syncs に ok = false と error だけを書く（dryRun のときは何も書かない）
 * - 名前・職制の照合は lib/sheets/names.ts。メンバーは作らない
 * - 写しの入れ替えが成功したら、続けて職制DB への反映（仮想プロジェクトとオーダーの追いかけ。lib/sheets/link-apply.ts）を
 *   別のトランザクションで流す。反映が失敗・保留でも写しの入れ替えは成功のまま（結果は company_sheet_syncs.link_* と返り値の links）
 */
import { and, asc, eq, isNotNull, isNull } from "drizzle-orm";
import { db as defaultDb, schema, type DbClient } from "@/db/client";
import type { TaskSheetSource } from "./google-sheets";
import { reconcileCompanyLinks, type LinkOutcome } from "./link-apply";
import { makeNameMatcher, makeShokuseiMatcher, splitPeople, stripAnnotations } from "./names";
import { readTaskSheet } from "./read-task-sheet";
import type { ParsedSheet } from "./task-sheet";

export type SyncCounts = {
  projects: number;
  /** タスク一覧の行。 */
  tasks: number;
  /** 完了・停止タブの行。 */
  archivedTasks: number;
  /** PJ ID が空のタスク。 */
  tasksWithoutProject: number;
  /** メンバーに一致しなかった名前（責任者・担当・作業に関わる人。括弧書きを外した形）。 */
  unmatchedNames: string[];
  /** 職制に一致しなかった職制の文字。 */
  unmatchedShokusei: string[];
  /** 読めなかった値など（lib/sheets/task-sheet.ts）。 */
  warnings: string[];
};

export type SyncResult =
  | { companyId: number; ok: true; dryRun: boolean; counts: SyncCounts; links?: LinkOutcome }
  | { companyId: number; ok: false; dryRun: boolean; error: string };

type ProjectRow = Omit<typeof schema.sheetProjects.$inferInsert, "id">;
type TaskRow = Omit<typeof schema.sheetTasks.$inferInsert, "id" | "sheetProjectId">;

/** 照合を済ませた行（DB に入れる形）と件数。DB の読み書きはしない。 */
export function resolveSheet(
  companyId: number,
  parsed: ParsedSheet,
  members: readonly { id: number; name: string }[],
  shokusei: readonly { id: number; code: string; name: string }[],
  /** 職制が書かれていないプロジェクトに入れる職制（companies.db_default_shokusei_id）。今ある職制でなければ使わない。 */
  defaultShokuseiId: number | null = null,
): { projects: ProjectRow[]; tasks: TaskRow[]; counts: SyncCounts } {
  const memberOf = makeNameMatcher(members);
  const shokuseiOf = makeShokuseiMatcher(shokusei);
  const unmatched = new Set<string>();
  const unmatchedShokusei = new Set<string>();
  const match = (raw: string | null): number | null => {
    if (raw === null) return null;
    const id = memberOf(raw);
    if (id === null) {
      const label = stripAnnotations(raw);
      if (label) unmatched.add(label);
    }
    return id;
  };

  const fallbackShokuseiId = defaultShokuseiId !== null && shokusei.some((s) => s.id === defaultShokuseiId) ? defaultShokuseiId : null;
  const projects: ProjectRow[] = parsed.projects.map((p) => {
    const shokuseiId = p.shokuseiLabel === null ? fallbackShokuseiId : shokuseiOf(p.shokuseiLabel);
    if (shokuseiId === null && p.shokuseiLabel !== null) unmatchedShokusei.add(p.shokuseiLabel);
    return {
      companyId,
      pjId: p.pjId,
      division: p.division,
      name: p.name,
      goal: p.goal,
      ownerName: p.ownerName,
      ownerMemberId: match(p.ownerName),
      shokuseiLabel: p.shokuseiLabel,
      shokuseiId,
      status: p.status,
      sortOrder: p.sortOrder,
    };
  });

  const tasks: TaskRow[] = parsed.tasks.map((t) => {
    const collaboratorIds: number[] = [];
    for (const name of splitPeople(t.collaboratorsText)) {
      const id = match(name);
      if (id !== null && !collaboratorIds.includes(id)) collaboratorIds.push(id);
    }
    return {
      companyId,
      taskNo: t.taskNo,
      pjId: t.pjId,
      title: t.title,
      doneCriteria: t.doneCriteria,
      assigneeName: t.assigneeName,
      assigneeMemberId: match(t.assigneeName),
      collaboratorsText: t.collaboratorsText,
      collaboratorMemberIds: collaboratorIds,
      priority: t.priority,
      startDate: t.startDate,
      dueDate: t.dueDate,
      status: t.status,
      delayText: t.delayText,
      note: t.note,
      baselineDue: t.baselineDue,
      dueEnteredBy: t.dueEnteredBy,
      inArchiveTab: t.inArchiveTab,
      sortOrder: t.sortOrder,
    };
  });

  const collator = new Intl.Collator("ja");
  return {
    projects,
    tasks,
    counts: {
      projects: projects.length,
      tasks: tasks.filter((t) => !t.inArchiveTab).length,
      archivedTasks: tasks.filter((t) => t.inArchiveTab).length,
      tasksWithoutProject: tasks.filter((t) => t.pjId === null).length,
      unmatchedNames: [...unmatched].sort(collator.compare),
      unmatchedShokusei: [...unmatchedShokusei].sort(collator.compare),
      warnings: parsed.warnings,
    },
  };
}

/** 失敗を記録する（写しには触れない）。前回の成功の日時と件数は残す。 */
async function recordFailure(q: DbClient, companyId: number, error: string, now: Date) {
  await q
    .insert(schema.companySheetSyncs)
    .values({ companyId, syncedAt: now, ok: false, error })
    .onConflictDoUpdate({ target: schema.companySheetSyncs.companyId, set: { syncedAt: now, ok: false, error } });
}

const CHUNK = 500;

/**
 * 1 社を読み込む。dryRun は読むだけで何も書かない。
 * forceLinks は職制DB への反映の守り（大きく崩れた日に止める）を越える（管理者の「今すぐ読み込む」）。
 */
export async function syncCompanySheet(
  companyId: number,
  source: TaskSheetSource,
  opts: { dryRun?: boolean; now?: Date; forceLinks?: boolean } = {},
  q: DbClient = defaultDb,
): Promise<SyncResult> {
  const dryRun = opts.dryRun === true;
  const now = opts.now ?? new Date();
  const [company] = await q
    .select({
      id: schema.companies.id,
      name: schema.companies.name,
      taskSheetId: schema.companies.taskSheetId,
      dbDefaultShokuseiId: schema.companies.dbDefaultShokuseiId,
    })
    .from(schema.companies)
    .where(eq(schema.companies.id, companyId));
  if (!company) return { companyId, ok: false, dryRun, error: "会社が見つかりません" };
  if (!company.taskSheetId) return { companyId, ok: false, dryRun, error: "タスク表のスプレッドシート ID が入っていません" };

  const fail = async (error: string): Promise<SyncResult> => {
    if (!dryRun) await recordFailure(q, companyId, error, now);
    return { companyId, ok: false, dryRun, error };
  };

  let parsed: ParsedSheet;
  try {
    parsed = await readTaskSheet(source, company.taskSheetId, company.name);
  } catch (err) {
    return fail(err instanceof Error ? err.message : String(err));
  }

  const [members, shokusei] = await Promise.all([
    q.select({ id: schema.members.id, name: schema.members.name }).from(schema.members).where(isNull(schema.members.archivedAt)),
    q
      .select({ id: schema.shokusei.id, code: schema.shokusei.code, name: schema.shokusei.name })
      .from(schema.shokusei)
      .where(isNull(schema.shokusei.archivedAt))
      .orderBy(asc(schema.shokusei.sortOrder)),
  ]);
  const resolved = resolveSheet(companyId, parsed, members, shokusei, company.dbDefaultShokuseiId);
  if (dryRun) return { companyId, ok: true, dryRun, counts: resolved.counts };

  try {
    await q.transaction(async (tx) => {
      await tx.delete(schema.sheetTasks).where(eq(schema.sheetTasks.companyId, companyId));
      await tx.delete(schema.sheetProjects).where(eq(schema.sheetProjects.companyId, companyId));
      const inserted = await tx
        .insert(schema.sheetProjects)
        .values(resolved.projects)
        .returning({ id: schema.sheetProjects.id, pjId: schema.sheetProjects.pjId });
      const projectIdOf = new Map(inserted.map((r) => [r.pjId, r.id] as const));
      const rows = resolved.tasks.map((t) => ({ ...t, sheetProjectId: t.pjId == null ? null : (projectIdOf.get(t.pjId) ?? null) }));
      for (let i = 0; i < rows.length; i += CHUNK) await tx.insert(schema.sheetTasks).values(rows.slice(i, i + CHUNK));
      const set = { syncedAt: now, ok: true, error: null, lastOkAt: now, counts: resolved.counts };
      await tx
        .insert(schema.companySheetSyncs)
        .values({ companyId, ...set })
        .onConflictDoUpdate({ target: schema.companySheetSyncs.companyId, set });
    });
  } catch (err) {
    console.error(`[sheet-sync] company ${companyId}: 書き込みに失敗`, err);
    return fail(`取り込みの書き込みに失敗しました（${err instanceof Error ? err.message.slice(0, 200) : "不明なエラー"}）`);
  }
  const links = await reconcileCompanyLinks(companyId, { force: opts.forceLinks === true, now }, q);
  return { companyId, ok: true, dryRun, counts: resolved.counts, links };
}

/**
 * タスク表のスプレッドシート ID が入っている（アーカイブしていない）会社。会社DB の並び（db_sort_order → 会社の並び順）。
 * 見てよいかは呼ぶ側で絞る（lib/sheets/access.ts の visibleCompanyDbs）。
 */
export async function companiesWithSheet(q: DbClient = defaultDb) {
  return q
    .select({ id: schema.companies.id, name: schema.companies.name, dbViewerShokuseiIds: schema.companies.dbViewerShokuseiIds })
    .from(schema.companies)
    .where(and(isNull(schema.companies.archivedAt), isNotNull(schema.companies.taskSheetId)))
    .orderBy(asc(schema.companies.dbSortOrder), asc(schema.companies.sortOrder), asc(schema.companies.id));
}
