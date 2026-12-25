/**
 * 会社DB の担当（会社のタスク表スプレッドシートの写し sheet_tasks。spec「会社DB」）。
 * 担当（assignee_member_id）に一致したメンバーにだけ、期日の 7 日前・3 日前・当日と、過ぎたら毎朝届ける（lib/notify/reminder.ts）。
 * 期限切れでも上の人には足さない（会社の表の持ち主・上下は職制の仕組みと別なので、職制の主・上長を当てはめない）。作業に関わる人・責任者には送らない。
 * 閉じたもの（状態が完了・停止、「完了・停止」タブの行）は lib/sheets/view.ts の isClosed で落とす（画面と同じ判定）。
 * 最後の読み込みが失敗している会社（company_sheet_syncs.ok = false）と、まだ読めたことの無い会社は載せない（古い写しで催促しないため）。
 * 行のリンクはその会社の会社DB のタスクタブを「担当＝自分」で開く。
 */
import { and, asc, eq, isNotNull, isNull, lt } from "drizzle-orm";
import { fmtDate, isoDate, parseDate } from "@/lib/onoff/dates";
import { isClosed } from "@/lib/sheets/view";
import type { DigestItem, DigestProvider } from "../digest";
import { companyTaskRecipients } from "../recipients";
import { reminderHorizon, reminderStage, type NotifyDayFn } from "../reminder";
import { canSeeCompanyDb } from "../visibility";

export type DueCompanyTask = {
  id: number;
  companyId: number;
  companyName: string;
  /** その会社DB を見られる職制（companies.db_viewer_shokusei_ids。空 = 社員は全員）。見てよくない担当には送らない。 */
  dbViewerShokuseiIds: readonly number[];
  /** 最後の読み込みが成功しているか（company_sheet_syncs.ok。読み込みの行が無ければ false）。 */
  syncOk: boolean;
  taskNo: string;
  title: string;
  status: string | null;
  inArchiveTab: boolean;
  /** 期日。無いものは載せない（期日の段が決まらないため）。 */
  dueDate: Date | null;
  assigneeMemberId: number | null;
  pjId: string | null;
  /** プロジェクト一覧にあれば、その中分類（プロジェクト名）。 */
  projectName: string | null;
};

/** 会社DB のタスクタブを「担当＝自分」で開くパス（app/company/[id]/page.tsx の ?tab=tasks&assignee=me）。 */
export const companyTasksPath = (companyId: number) => `/company/${companyId}?tab=tasks&assignee=me`;

export function companyTaskItems(tasks: readonly DueCompanyTask[], today: Date, isDay: NotifyDayFn, companyUrl: (companyId: number) => string): DigestItem[] {
  const out: DigestItem[] = [];
  for (const t of tasks) {
    if (!t.syncOk || isClosed(t) || t.dueDate === null) continue;
    const stage = reminderStage(t.dueDate, today, isDay);
    if (!stage) continue;
    const pj = t.projectName ?? t.pjId;
    const where = [t.companyName && `会社：${t.companyName}`, pj && `プロジェクト：${pj}`].filter((s): s is string => !!s).join("・");
    for (const id of companyTaskRecipients(t)) {
      out.push({
        recipientMemberId: id,
        key: `company_task:${t.id}`,
        line: `${fmtDate(t.dueDate)}　タスク「${t.title}」${where ? `（${where}）` : ""}`,
        url: companyUrl(t.companyId),
        stage,
        sortKey: `${isoDate(t.dueDate)}#${String(t.companyId).padStart(9, "0")}#${t.taskNo}#${String(t.id).padStart(9, "0")}`,
        visibleTo: canSeeCompanyDb({ id: t.companyId, dbViewerShokuseiIds: t.dbViewerShokuseiIds }),
      });
    }
  }
  return out;
}

export const companyTasksProvider: DigestProvider = {
  key: "company_tasks",
  title: "会社DB の担当",
  async collect(ctx) {
    const { db, schema } = await import("@/db/client");
    const T = schema.sheetTasks;
    const C = schema.companies;
    const S = schema.companySheetSyncs;
    const P = schema.sheetProjects;
    const rows = await db
      .select({
        id: T.id,
        companyId: C.id,
        companyName: C.name,
        dbViewerShokuseiIds: C.dbViewerShokuseiIds,
        syncOk: S.ok,
        taskNo: T.taskNo,
        title: T.title,
        status: T.status,
        inArchiveTab: T.inArchiveTab,
        dueDate: T.dueDate,
        assigneeMemberId: T.assigneeMemberId,
        pjId: T.pjId,
        projectName: P.name,
      })
      .from(T)
      .innerJoin(C, eq(C.id, T.companyId))
      .leftJoin(S, eq(S.companyId, C.id))
      .leftJoin(P, eq(P.id, T.sheetProjectId))
      // 会社DB を出す会社（タスク表の ID があってアーカイブしていない。lib/sheets/queries.ts と同じ）の、担当がメンバーに一致した行だけ
      .where(and(isNull(C.archivedAt), isNotNull(C.taskSheetId), isNotNull(T.assigneeMemberId), eq(T.inArchiveTab, false), lt(T.dueDate, isoDate(reminderHorizon(ctx.today, ctx.isNotifyDay)))))
      .orderBy(asc(T.dueDate), asc(T.id));
    const tasks = rows.map(
      (r): DueCompanyTask => ({
          id: r.id,
          companyId: r.companyId,
          companyName: r.companyName,
          dbViewerShokuseiIds: r.dbViewerShokuseiIds,
          syncOk: r.syncOk === true,
          taskNo: r.taskNo,
          title: r.title,
          status: r.status,
          inArchiveTab: r.inArchiveTab,
          dueDate: parseDate(r.dueDate),
          assigneeMemberId: r.assigneeMemberId,
          pjId: r.pjId,
          projectName: r.projectName,
      }),
    );
    return companyTaskItems(tasks, ctx.today, ctx.isNotifyDay, (id) => ctx.url(companyTasksPath(id)));
  },
};
