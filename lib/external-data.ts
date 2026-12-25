/**
 * 外部の人（Actor.isExternal）の画面が読むもの（サーバ専用・読むだけ）。docs/spec.md §3「外部」。
 * どの行を出すかは lib/authz の can（EXTERNAL_RULES）と lib/external.ts の純関数で決め、ここでは読んで絞るだけ。
 * 返す形には、お金（合意金額・単価・コスト）・時間（予算時間・見込み時間・ログ）・本文・議事録を入れない（画面に渡らないように）。
 */
import "server-only";
import { and, asc, inArray, isNull } from "drizzle-orm";
import { db, schema } from "@/db/client";
import { can, type Actor } from "@/lib/authz";
import { externalCompanyRows, externalVisibleTasks } from "@/lib/external";
import { loadCompanyDb } from "@/lib/sheets/queries";
import { companyDbRef } from "@/lib/sheets/access";
import { loadTasks, loadVisibleProjects, refOf, type ProjectWithMembers } from "@/app/p/_lib/data";
import type { ProjectStatus } from "@/lib/status";
import type { TaskStatus } from "@/db/schema";

export type ExternalPerson = { id: number; name: string; external: boolean };

export type ExternalTaskView = {
  id: number;
  title: string;
  status: TaskStatus;
  assignee: ExternalPerson | null;
  startDate: string | null;
  dueDate: string | null;
};

export type ExternalProjectView = {
  id: number;
  name: string;
  status: ProjectStatus;
  shokuseiId: number;
  shokuseiName: string;
  shokuseiCode: string;
  companyName: string | null;
  brandName: string | null;
  kgi: string | null;
  startDate: string | null;
  endDate: string | null;
  owner: ExternalPerson | null;
  members: ExternalPerson[];
  tasks: ExternalTaskView[];
};

type Names = {
  person: (id: number | null) => ExternalPerson | null;
  shokusei: Map<number, { name: string; code: string }>;
  company: Map<number, string>;
  brand: Map<number, string>;
};

/** 名前の引き当て（在籍中の人だけ。外部の人には「外部」を付ける）。 */
async function loadNames(): Promise<Names> {
  const [people, shokusei, companies, brands] = await Promise.all([
    db
      .select({ id: schema.members.id, name: schema.members.name, isExternal: schema.members.isExternal })
      .from(schema.members)
      .where(isNull(schema.members.archivedAt)),
    db.select({ id: schema.shokusei.id, name: schema.shokusei.name, code: schema.shokusei.code }).from(schema.shokusei),
    db.select({ id: schema.companies.id, name: schema.companies.name }).from(schema.companies),
    db.select({ id: schema.brands.id, name: schema.brands.name }).from(schema.brands),
  ]);
  const byId = new Map(people.map((p) => [p.id, { id: p.id, name: p.name, external: p.isExternal }]));
  return {
    person: (id) => (id === null ? null : (byId.get(id) ?? null)),
    shokusei: new Map(shokusei.map((s) => [s.id, { name: s.name, code: s.code }])),
    company: new Map(companies.map((c) => [c.id, c.name])),
    brand: new Map(brands.map((b) => [b.id, b.name])),
  };
}

function toView(actor: Actor, p: ProjectWithMembers, tasks: Awaited<ReturnType<typeof loadTasks>>, names: Names): ExternalProjectView {
  const s = names.shokusei.get(p.shokuseiId);
  return {
    id: p.id,
    name: p.name,
    status: p.status,
    shokuseiId: p.shokuseiId,
    shokuseiName: s?.name ?? "職制",
    shokuseiCode: s?.code ?? "",
    companyName: p.companyId === null ? null : (names.company.get(p.companyId) ?? null),
    brandName: p.brandId === null ? null : (names.brand.get(p.brandId) ?? null),
    kgi: p.kgi,
    startDate: p.startDate,
    endDate: p.endDate,
    owner: names.person(p.ownerMemberId),
    members: p.memberIds.map((id) => names.person(id)).filter((x): x is ExternalPerson => x !== null),
    tasks: externalVisibleTasks(actor.id, p, tasks.filter((t) => t.projectId === p.id)).map((t) => ({
      id: t.id,
      title: t.title,
      status: t.status,
      assignee: names.person(t.assigneeMemberId),
      startDate: t.startDate,
      dueDate: t.dueDate,
    })),
  };
}

/**
 * 外部の人が見られる職制DB のプロジェクト（アーカイブ以外）と、出してよいタスク。shokuseiId を渡すとその職制だけ。
 * 見られるか（指定の職制・非公開でない・本人がメンバーか担当）は can(actor, "project.view") が決める。
 */
export async function loadExternalProjects(actor: Actor, shokuseiId?: number): Promise<ExternalProjectView[]> {
  if (actor.isExternal !== true) return [];
  if (shokuseiId !== undefined && !(actor.externalShokuseiIds?.has(shokuseiId) ?? false)) return [];
  const projects = await loadVisibleProjects(actor, shokuseiId === undefined ? {} : { shokuseiId });
  if (projects.length === 0) return [];
  const [tasks, names] = await Promise.all([loadTasks(projects.map((p) => p.id)), loadNames()]);
  return projects.map((p) => toView(actor, p, tasks, names));
}

/** 1 件。見られなければ null（呼ぶ側で 404 にする）。 */
export async function loadExternalProject(actor: Actor, project: ProjectWithMembers): Promise<ExternalProjectView | null> {
  if (actor.isExternal !== true || !can(actor, "project.view", refOf(project))) return null;
  const [tasks, names] = await Promise.all([loadTasks([project.id]), loadNames()]);
  return toView(actor, project, tasks, names);
}

export type ExternalSheetProject = {
  pjId: string;
  division: string | null;
  name: string;
  goal: string | null;
  owner: string | null;
  status: string | null;
};

export type ExternalSheetTask = {
  taskNo: string;
  pjId: string | null;
  projectName: string | null;
  title: string;
  doneCriteria: string | null;
  assignee: string | null;
  collaborators: string | null;
  startDate: string | null;
  dueDate: string | null;
  status: string | null;
  inArchiveTab: boolean;
  /** 本人が担当（ホームの「自分の担当タスク」）。 */
  mine: boolean;
};

export type ExternalCompanyView = {
  company: { id: number; name: string };
  lastOkAt: Date | null;
  projects: ExternalSheetProject[];
  tasks: ExternalSheetTask[];
};

/**
 * 外部の人が見られる会社DB の写しのうち、本人が責任者・担当・作業に関わる人のプロジェクトとタスク（lib/external.ts の externalCompanyRows）。
 * 見てよい会社でなければ null。スプレッドシートの ID・読み込みの詳細は返さない。
 */
export async function loadExternalCompany(actor: Actor, companyId: number): Promise<ExternalCompanyView | null> {
  if (actor.isExternal !== true) return null;
  const data = await loadCompanyDb(companyId);
  if (!data || !can(actor, "company.view", companyDbRef(data.company))) return null;
  const rows = externalCompanyRows(actor.id, data.projects, data.tasks);
  const names = await loadNames();
  const label = (memberId: number | null, raw: string | null) => names.person(memberId)?.name ?? raw;
  const projectName = new Map(data.projects.map((p) => [p.pjId, p.name]));
  return {
    company: { id: data.company.id, name: data.company.name },
    lastOkAt: data.sync?.lastOkAt ?? null,
    projects: rows.projects.map((p) => ({
      pjId: p.pjId,
      division: p.division,
      name: p.name,
      goal: p.goal,
      owner: label(p.ownerMemberId, p.ownerName),
      status: p.status,
    })),
    tasks: rows.tasks.map((t) => ({
      taskNo: t.taskNo,
      pjId: t.pjId,
      projectName: t.pjId === null ? null : (projectName.get(t.pjId) ?? null),
      title: t.title,
      doneCriteria: t.doneCriteria,
      assignee: label(t.assigneeMemberId, t.assigneeName),
      collaborators: t.collaboratorsText,
      startDate: t.startDate,
      dueDate: t.dueDate,
      status: t.status,
      inArchiveTab: t.inArchiveTab,
      mine: t.assigneeMemberId === actor.id,
    })),
  };
}

/** サイドバー・ホームに出す、外部の人が見てよい職制DB と会社DB（アーカイブしていないもの。会社DB はタスク表のある会社だけ）。 */
export async function loadExternalScope(actor: Actor): Promise<{ shokusei: { id: number; code: string; name: string; color: string }[]; companies: { id: number; name: string }[] }> {
  if (actor.isExternal !== true) return { shokusei: [], companies: [] };
  const sids = [...(actor.externalShokuseiIds ?? [])];
  const cids = [...(actor.externalCompanyIds ?? [])];
  const [shokusei, companies] = await Promise.all([
    sids.length === 0
      ? []
      : db
          .select({ id: schema.shokusei.id, code: schema.shokusei.code, name: schema.shokusei.name, color: schema.shokusei.color })
          .from(schema.shokusei)
          .where(and(inArray(schema.shokusei.id, sids), isNull(schema.shokusei.archivedAt)))
          .orderBy(asc(schema.shokusei.sortOrder), asc(schema.shokusei.id)),
    cids.length === 0
      ? []
      : db
          .select({
            id: schema.companies.id,
            name: schema.companies.name,
            taskSheetId: schema.companies.taskSheetId,
            dbViewerShokuseiIds: schema.companies.dbViewerShokuseiIds,
          })
          .from(schema.companies)
          .where(and(inArray(schema.companies.id, cids), isNull(schema.companies.archivedAt)))
          .orderBy(asc(schema.companies.sortOrder), asc(schema.companies.id)),
  ]);
  return {
    shokusei,
    companies: companies.filter((c) => c.taskSheetId !== null && can(actor, "company.view", companyDbRef(c))).map((c) => ({ id: c.id, name: c.name })),
  };
}
