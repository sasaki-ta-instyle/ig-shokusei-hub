/**
 * メンバーの仕事台帳（design.md §6-2・§16-2）。純関数・DB 非依存。
 * クライアント → 仕事（KGI → 結果）→ タスク（KPI）の順に、時間・コスト・締め切り・判定を並べる。
 *
 * - 時間・コストは承認済みのログだけで数える（spec §4）。未承認の時間は unapprovedHours として別に持つ
 * - コスト = ログ 1 行ずつ、メンバーの実際の給与から出す時給で数える（wage.ts の logCost。残業は割増、法定福利費込み）
 * - 時給が引けないログは時間に入れ、コストには入れず missingWage を立てる（0 円として黙って通さない）
 * - 経費で持つ人（グレード I・社員以外）のログは時間に入れ、コストは 0（時給なしにはしない）
 * - プロジェクトに付かないログ（教育・職制の定例）は「プロジェクト外」として職制ごとに分ける
 * - プロジェクトに付くがタスクに付かないログは、その仕事の「定例・2 時間未満の作業」行にまとめる
 * - KPI 達成 n/m：判定（above / meet / below）が付いたタスクのうち above・meet の数
 * - 締め切り守れた n/m：締め切りと完了日がそろったタスクのうち 完了日 ≦ 締め切り の数
 */
import { isExpensed, logCost, type WageLookup } from "./wage";
import type { Judgement, TaskStatus } from "@/db/schema";

export type LedgerLogIn = {
  memberId: number;
  /** 週の月曜 'YYYY-MM-DD'。 */
  weekStart: string;
  shokuseiId: number;
  companyId: number | null;
  projectId: number | null;
  taskId: number | null;
  hours: number;
  overtimeHours: number;
  approved: boolean;
};

export type LedgerTaskIn = {
  id: number;
  projectId: number;
  title: string;
  kpi: string | null;
  dueDate: string | null;
  completedAt: string | null;
  status: TaskStatus;
  estimatedHours: number | null;
  judgement: Judgement | null;
  judgementReason: string | null;
};

export type LedgerProjectIn = {
  id: number;
  name: string;
  companyId: number | null;
  kgi: string | null;
  kgiResult: string | null;
};

export type LedgerInput = {
  logs: readonly LedgerLogIn[];
  /** 本人の担当タスク＋本人がログを書いたタスク。 */
  tasks: readonly LedgerTaskIn[];
  projects: readonly LedgerProjectIn[];
  companies: readonly { id: number; name: string }[];
  shokusei: readonly { id: number; name: string }[];
  /** メンバー × 週の時給。 */
  wageOf: WageLookup;
};

export type HoursCost = {
  hours: number;
  /** hours（承認済み）のうち残業。 */
  overtimeHours: number;
  unapprovedHours: number;
  cost: number;
  /** 時給が引けない承認済みのログがある（cost はその分を含まない）。 */
  missingWage: boolean;
};

export type LedgerTaskRow = HoursCost & {
  kind: "task";
  task: LedgerTaskIn;
  /** null = まだ決まらない（締め切りか完了日が無い）。 */
  deadlineKept: boolean | null;
  /** null = 判定なし。 */
  kpiAchieved: boolean | null;
  /** 完了日 − 締め切り（日）。正なら遅れ。締め切りか完了日が無ければ null。 */
  lateDays: number | null;
};

export type LedgerMiscRow = HoursCost & { kind: "misc" };

export type LedgerProjectGroup = HoursCost & {
  /** null = 仕事に付かないログ（会社だけ選んだもの）。 */
  project: LedgerProjectIn | null;
  rows: (LedgerTaskRow | LedgerMiscRow)[];
};

export type LedgerTotals = HoursCost & {
  estimatedHours: number;
  projectCount: number;
  taskCount: number;
  kpi: { achieved: number; judged: number };
  deadline: { kept: number; due: number };
};

export type LedgerClient = {
  /** null = 会社なし（グループ全体向けなど）。 */
  companyId: number | null;
  name: string;
  projects: LedgerProjectGroup[];
  subtotal: LedgerTotals;
};

export type LedgerOutside = HoursCost & { shokuseiId: number; name: string };

export type Ledger = {
  clients: LedgerClient[];
  /** プロジェクト外（教育・職制の定例）。 */
  outside: LedgerOutside[];
  total: LedgerTotals & { clientCount: number };
};

const ZERO: HoursCost = { hours: 0, overtimeHours: 0, unapprovedHours: 0, cost: 0, missingWage: false };

/** 0.5 刻みの時間を誤差なく足す。 */
function addHours(a: number, b: number): number {
  return (Math.round(a * 2) + Math.round(b * 2)) / 2;
}

/** 時間の合計（0.5 刻みを誤差なく足す。0.1 刻みまでは 10 倍で足す）。 */
/** 時間の合計（0.1 刻みまでを誤差なく足す）。null は 0 として数える。 */
export function sumHours(values: readonly (number | string | null)[]): number {
  return values.reduce<number>((s, v) => s + Math.round(Number(v ?? 0) * 10), 0) / 10;
}

function addHc(a: HoursCost, b: HoursCost): HoursCost {
  return {
    hours: addHours(a.hours, b.hours),
    overtimeHours: addHours(a.overtimeHours, b.overtimeHours),
    unapprovedHours: addHours(a.unapprovedHours, b.unapprovedHours),
    cost: a.cost + b.cost,
    missingWage: a.missingWage || b.missingWage,
  };
}

function logHc(l: LedgerLogIn, wageOf: WageLookup): HoursCost {
  if (!l.approved) return { ...ZERO, unapprovedHours: l.hours };
  const wage = wageOf(l.memberId, l.weekStart);
  if (wage === null) return { ...ZERO, hours: l.hours, overtimeHours: l.overtimeHours, missingWage: true };
  if (isExpensed(wage)) return { ...ZERO, hours: l.hours, overtimeHours: l.overtimeHours };
  return { ...ZERO, hours: l.hours, overtimeHours: l.overtimeHours, cost: logCost(l.hours, l.overtimeHours, wage) };
}

export function deadlineKept(t: Pick<LedgerTaskIn, "dueDate" | "completedAt">): boolean | null {
  if (!t.dueDate || !t.completedAt) return null;
  return t.completedAt <= t.dueDate;
}

export function lateDays(t: Pick<LedgerTaskIn, "dueDate" | "completedAt">): number | null {
  if (!t.dueDate || !t.completedAt) return null;
  const ms = (iso: string) => Date.UTC(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1, Number(iso.slice(8, 10)));
  return Math.round((ms(t.completedAt) - ms(t.dueDate)) / 86_400_000);
}

export function kpiAchieved(j: Judgement | null): boolean | null {
  if (j === null) return null;
  return j === "above" || j === "meet";
}

function totalsOf(groups: readonly LedgerProjectGroup[]): LedgerTotals {
  let hc = ZERO;
  let estimatedHours = 0;
  let taskCount = 0;
  const kpi = { achieved: 0, judged: 0 };
  const deadline = { kept: 0, due: 0 };
  for (const g of groups) {
    hc = addHc(hc, g);
    for (const r of g.rows) {
      if (r.kind !== "task") continue;
      taskCount++;
      if (r.task.estimatedHours !== null) estimatedHours = addHours(estimatedHours, r.task.estimatedHours);
      if (r.kpiAchieved !== null) {
        kpi.judged++;
        if (r.kpiAchieved) kpi.achieved++;
      }
      if (r.deadlineKept !== null) {
        deadline.due++;
        if (r.deadlineKept) deadline.kept++;
      }
    }
  }
  return { ...hc, estimatedHours, projectCount: groups.filter((g) => g.project !== null).length, taskCount, kpi, deadline };
}

export function buildLedger(input: LedgerInput): Ledger {
  const projectById = new Map(input.projects.map((p) => [p.id, p]));
  const taskById = new Map(input.tasks.map((t) => [t.id, t]));
  const companyName = new Map(input.companies.map((c) => [c.id, c.name]));
  const shokuseiName = new Map(input.shokusei.map((s) => [s.id, s.name]));

  // タスクごと・仕事ごと（タスクなし）・会社ごと（仕事なし）・職制ごと（プロジェクト外）に時間を集める
  const byTask = new Map<number, HoursCost>();
  const byProjectMisc = new Map<number, HoursCost>();
  const byCompanyMisc = new Map<number | null, HoursCost>();
  const outside = new Map<number, HoursCost>();

  const bump = <K>(m: Map<K, HoursCost>, k: K, v: HoursCost) => m.set(k, addHc(m.get(k) ?? ZERO, v));

  for (const l of input.logs) {
    const hc = logHc(l, input.wageOf);
    if (l.taskId !== null) {
      const t = taskById.get(l.taskId);
      if (!t) throw new Error(`ledger: unknown task ${l.taskId}`);
      bump(byTask, l.taskId, hc);
    } else if (l.projectId !== null) {
      if (!projectById.has(l.projectId)) throw new Error(`ledger: unknown project ${l.projectId}`);
      bump(byProjectMisc, l.projectId, hc);
    } else if (l.companyId !== null) {
      bump(byCompanyMisc, l.companyId, hc);
    } else {
      bump(outside, l.shokuseiId, hc);
    }
  }

  // 仕事ごとにタスク行を作る（担当タスクは時間 0 でも出す）
  const groups = new Map<number, LedgerProjectGroup>();
  const groupOf = (projectId: number): LedgerProjectGroup => {
    let g = groups.get(projectId);
    if (!g) {
      const project = projectById.get(projectId);
      if (!project) throw new Error(`ledger: unknown project ${projectId}`);
      g = { project, rows: [], ...ZERO };
      groups.set(projectId, g);
    }
    return g;
  };
  const sortedTasks = [...input.tasks].sort(
    (a, b) => (a.dueDate ?? "9999").localeCompare(b.dueDate ?? "9999") || a.id - b.id,
  );
  for (const t of sortedTasks) {
    const hc = byTask.get(t.id) ?? ZERO;
    const g = groupOf(t.projectId);
    g.rows.push({ kind: "task", task: t, ...hc, deadlineKept: deadlineKept(t), kpiAchieved: kpiAchieved(t.judgement), lateDays: lateDays(t) });
    Object.assign(g, addHc(g, hc));
  }
  for (const [projectId, hc] of byProjectMisc) {
    const g = groupOf(projectId);
    g.rows.push({ kind: "misc", ...hc });
    Object.assign(g, addHc(g, hc));
  }

  // 会社ごとにまとめる
  const clients = new Map<number | null, LedgerProjectGroup[]>();
  for (const g of groups.values()) {
    const key = g.project?.companyId ?? null;
    clients.set(key, [...(clients.get(key) ?? []), g]);
  }
  for (const [companyId, hc] of byCompanyMisc) {
    clients.set(companyId, [...(clients.get(companyId) ?? []), { project: null, rows: [{ kind: "misc", ...hc }], ...hc }]);
  }

  const clientList: LedgerClient[] = [...clients.entries()]
    .map(([companyId, projects]) => ({
      companyId,
      name: companyId === null ? "会社なし" : (companyName.get(companyId) ?? `会社 ${companyId}`),
      projects: projects.sort((a, b) => (a.project === null ? 1 : b.project === null ? -1 : a.project.id - b.project.id)),
      subtotal: totalsOf(projects),
    }))
    .sort((a, b) => (a.companyId === null ? 1 : b.companyId === null ? -1 : a.companyId - b.companyId));

  const outsideList: LedgerOutside[] = [...outside.entries()]
    .map(([shokuseiId, hc]) => ({ shokuseiId, name: shokuseiName.get(shokuseiId) ?? `職制 ${shokuseiId}`, ...hc }))
    .sort((a, b) => a.shokuseiId - b.shokuseiId);

  const all = clientList.flatMap((c) => c.projects);
  const t = totalsOf(all);
  const outsideHc = outsideList.reduce<HoursCost>((s, o) => addHc(s, o), ZERO);
  return {
    clients: clientList,
    outside: outsideList,
    total: { ...t, ...addHc(t, outsideHc), clientCount: clientList.filter((c) => c.companyId !== null).length },
  };
}

/** 「同じ種類のタスク」のキー。タイトル末尾の（…）（数量など）を外したもの。 */
export function taskKind(title: string): string {
  return title.replace(/[（(][^（）()]*[）)]\s*$/, "").trim();
}

/**
 * 前の期と比べた、同じ種類のタスク 1 件あたりの時間。
 * 両方の期に時間のある種類だけを返す（データが無ければ空 = 画面に出さない）。
 */
export function sameKindComparison(
  current: readonly { title: string; hours: number }[],
  previous: readonly { title: string; hours: number }[],
): { kind: string; previousAvg: number; currentAvg: number }[] {
  const avg = (rows: readonly { title: string; hours: number }[]) => {
    const m = new Map<string, { sum: number; n: number }>();
    for (const r of rows) {
      if (r.hours <= 0) continue;
      const k = taskKind(r.title);
      const cur = m.get(k) ?? { sum: 0, n: 0 };
      m.set(k, { sum: cur.sum + r.hours, n: cur.n + 1 });
    }
    return m;
  };
  const cur = avg(current);
  const prev = avg(previous);
  const out: { kind: string; previousAvg: number; currentAvg: number }[] = [];
  for (const [kind, c] of cur) {
    const p = prev.get(kind);
    if (!p) continue;
    out.push({ kind, previousAvg: Math.round((p.sum / p.n) * 10) / 10, currentAvg: Math.round((c.sum / c.n) * 10) / 10 });
  }
  return out.sort((a, b) => a.kind.localeCompare(b.kind, "ja"));
}
