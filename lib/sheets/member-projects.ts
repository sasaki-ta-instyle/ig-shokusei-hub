/**
 * 人のページの「会社のプロジェクト」（純関数）。会社DB（スプレッドシートの写し）のプロジェクトのうち、その人が
 * 責任者のもの、または終わっていないタスクの担当・作業に関わる人のもの。
 * - 終わったタスク（完了・停止と「完了・停止」タブの行）は数えない。責任者でも、プロジェクトの状態が完了・停止なら出さない
 * - 数は「自分の担当」で終わっていないものだけ（関わるだけのタスクは数えない）
 * - PJ ID の無いタスクは会社ごとに「PJなし」の 1 行にまとめる。プロジェクトの行に無い PJ ID は PJ ID を名前にして 1 行
 */
import { CLOSED_STATUSES, isClosed, isOverdue } from "./view";

export type CompanyProjectRole = "owner" | "assignee" | "collaborator";
export const COMPANY_PROJECT_ROLE_LABEL: Record<CompanyProjectRole, string> = { owner: "責任者", assignee: "担当", collaborator: "関わる" };
const ROLE_ORDER: readonly CompanyProjectRole[] = ["owner", "assignee", "collaborator"];

export type MemberCompanyProject = {
  companyId: number;
  companyName: string;
  /** null = PJ なし。 */
  pjId: string | null;
  name: string;
  status: string | null;
  roles: CompanyProjectRole[];
  /** 自分の担当で終わっていないタスクの数。 */
  myOpen: number;
  /** そのうち期日切れ。 */
  myOverdue: number;
  /** 自分の担当で終わっていないタスクの、いちばん近い期日（無ければ null）。 */
  nextDue: string | null;
};

type ProjectIn = { companyId: number; pjId: string; name: string; status: string | null; ownerMemberId: number | null; sortOrder: number };
type TaskIn = {
  companyId: number;
  pjId: string | null;
  status: string | null;
  inArchiveTab: boolean;
  dueDate: string | null;
  assigneeMemberId: number | null;
  collaboratorMemberIds: readonly number[];
};

/**
 * companies は会社DB を出す会社（並びは会社の並び順）。ここに無い会社の行は使わない。
 * 並び：いちばん近い期日（無いものは最後）→ 会社の並び → スプレッドシートの順（PJ なしは会社の最後）。
 */
export function memberCompanyProjects(
  memberId: number,
  companies: readonly { id: number; name: string }[],
  projects: readonly ProjectIn[],
  tasks: readonly TaskIn[],
  today: string,
): MemberCompanyProject[] {
  const companyIndex = new Map(companies.map((c, i) => [c.id, i] as const));
  const projectKey = (companyId: number, pjId: string | null) => `${companyId}\u0000${pjId ?? ""}`;
  const projectOf = new Map(projects.filter((p) => companyIndex.has(p.companyId)).map((p) => [projectKey(p.companyId, p.pjId), p] as const));

  type Acc = Omit<MemberCompanyProject, "roles"> & { order: number; roleSet: Set<CompanyProjectRole> };
  const acc = new Map<string, Acc>();
  const entry = (companyId: number, pjId: string | null): Acc => {
    const key = projectKey(companyId, pjId);
    const found = acc.get(key);
    if (found) return found;
    const p = pjId === null ? undefined : projectOf.get(key);
    const e: Acc = {
      companyId,
      companyName: companies[companyIndex.get(companyId)!].name,
      pjId,
      name: p?.name ?? (pjId === null ? "PJなし" : pjId),
      status: p?.status ?? null,
      myOpen: 0,
      myOverdue: 0,
      nextDue: null,
      order: p?.sortOrder ?? Number.MAX_SAFE_INTEGER,
      roleSet: new Set(),
    };
    acc.set(key, e);
    return e;
  };

  for (const p of projectOf.values()) {
    if (p.ownerMemberId !== memberId) continue;
    if (p.status !== null && CLOSED_STATUSES.has(p.status)) continue;
    entry(p.companyId, p.pjId).roleSet.add("owner");
  }
  for (const t of tasks) {
    if (!companyIndex.has(t.companyId) || isClosed(t)) continue;
    const mine = t.assigneeMemberId === memberId;
    const withMe = t.collaboratorMemberIds.includes(memberId);
    if (!mine && !withMe) continue;
    const e = entry(t.companyId, t.pjId);
    if (mine) {
      e.roleSet.add("assignee");
      e.myOpen += 1;
      if (isOverdue(t, today)) e.myOverdue += 1;
      if (t.dueDate !== null && (e.nextDue === null || t.dueDate < e.nextDue)) e.nextDue = t.dueDate;
    }
    if (withMe) e.roleSet.add("collaborator");
  }

  return [...acc.values()]
    .sort(
      (a, b) =>
        (a.nextDue === null ? 1 : 0) - (b.nextDue === null ? 1 : 0) ||
        (a.nextDue ?? "").localeCompare(b.nextDue ?? "") ||
        companyIndex.get(a.companyId)! - companyIndex.get(b.companyId)! ||
        a.order - b.order,
    )
    .map((e) => ({
      companyId: e.companyId,
      companyName: e.companyName,
      pjId: e.pjId,
      name: e.name,
      status: e.status,
      roles: ROLE_ORDER.filter((r) => e.roleSet.has(r)),
      myOpen: e.myOpen,
      myOverdue: e.myOverdue,
      nextDue: e.nextDue,
    }));
}

/** 行を押したときに開く会社DB のタスク：その PJ（PJ なしは none）。自分の担当があれば担当＝その人でも絞る。 */
export function memberCompanyProjectHref(row: Pick<MemberCompanyProject, "companyId" | "pjId" | "myOpen">, memberId: number): string {
  const q = new URLSearchParams({ tab: "tasks", pj: row.pjId ?? "none" });
  if (row.myOpen > 0) q.set("assignee", String(memberId));
  return `/company/${row.companyId}?${q.toString()}`;
}
