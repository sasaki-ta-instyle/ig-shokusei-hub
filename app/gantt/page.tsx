/**
 * 全体ガント（spec §5 /gantt）。全職制 → プロジェクト → タスク。
 * 絞り込み（職制・会社・メンバー・ステータス）と拡大は URL のクエリに持つ。見られるプロジェクトだけを出す。
 */
import "@/app/p/_components/hub.css";
import type { Metadata } from "next";
import { PageHeader } from "@/components/ui";
import { Gantt, type GanttZoom } from "@/components/gantt/Gantt";
import { requireActorPage } from "@/lib/session";
import { todayIso } from "@/lib/dates";
import { PROJECT_STATUS, PROJECT_STATUSES, parseProjectStatus } from "@/lib/status";
import { idParam, loadMasters, loadTasks, loadVisibleProjects, param } from "@/app/p/_lib/data";
import { ganttRowsFor, ganttSortGetters } from "@/app/p/_lib/gantt";
import { GanttSort } from "@/components/gantt/GanttSort";
import { sortRows } from "@/lib/table-sort";
import { getUserSort } from "@/lib/user-sort";
import { setUserSort } from "@/lib/actions/user-sort";
import { Filters } from "@/app/p/_components/Filters";
import { nameWithExternal } from "@/lib/master-labels";

export const metadata: Metadata = { title: "ガント | 職制ハブ", openGraph: { title: "ガント | 職制ハブ" } };
const ZOOMS: ReadonlySet<string> = new Set(["day", "week", "month"]);

export default async function GanttPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const actor = await requireActorPage();
  const sp = await searchParams;
  const today = todayIso();
  const statusRaw = param(sp, "status");
  const status = parseProjectStatus(statusRaw);
  const masters = await loadMasters();
  const sort = await getUserSort("ganttProjects", actor.id);
  const loaded = await loadVisibleProjects(actor, {
    shokuseiId: idParam(param(sp, "shokusei")),
    companyId: idParam(param(sp, "company")),
    memberId: idParam(param(sp, "member")),
    statuses: statusRaw === "all" ? "all" : status ? [status] : null,
  });
  // 並びは人ごと。職制のまとまりの中で並ぶ（buildGanttRows は職制ごとに入力の順を保つ）
  const projects = sortRows(loaded, ganttSortGetters(masters), sort);
  const tasks = await loadTasks(projects.map((p) => p.id));
  const rows = ganttRowsFor(actor, {
    groups: masters.shokusei,
    projects,
    tasks,
    members: masters.members,
    companyName: (id) => masters.companies.find((c) => c.id === id)?.name ?? null,
    today,
  });
  const zoomRaw = param(sp, "zoom");

  return (
    <div className="hub-page">
      <div>
        <PageHeader
          eyebrow="GANTT"
          title="ガント"
          description="全職制のプロジェクトとタスク。バーをドラッグすると期間を動かせます（動かせる権限のある行だけ）。プロジェクトの並びは「並び」で選べます（職制の中で並びます）。"
        />
        <Filters
          fields={[
            { name: "shokusei", label: "職制", placeholder: "すべて", options: masters.shokusei.map((s) => ({ value: String(s.id), label: s.name })) },
            { name: "company", label: "会社", placeholder: "すべて", options: masters.companies.map((c) => ({ value: String(c.id), label: c.name })) },
            { name: "member", label: "メンバー", placeholder: "すべて", options: masters.members.map((m) => ({ value: String(m.id), label: nameWithExternal(m.name, m.isExternal) })) },
            {
              name: "status",
              label: "ステータス",
              placeholder: "アーカイブ以外",
              options: [{ value: "all", label: "すべて" }, ...PROJECT_STATUSES.map((x) => ({ value: x, label: PROJECT_STATUS[x].label }))],
            },
          ]}
        />
      </div>
      <Gantt
        rows={rows}
        today={today}
        initialZoom={zoomRaw && ZOOMS.has(zoomRaw) ? (zoomRaw as GanttZoom) : "week"}
        syncZoomToUrl
        emptyLabel="条件に合うプロジェクトがありません"
        toolbarExtra={<GanttSort action={setUserSort} table="ganttProjects" sort={sort} />}
      />
    </div>
  );
}
