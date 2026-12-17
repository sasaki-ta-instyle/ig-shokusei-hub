/**
 * SMART 目標の「つなぐ先」として何を選べるか（純関数。DB から集めるのは lib/goals/link-data.ts）。
 * - 人を率いる人（役割が職制長・上長か、だれかの上長になっている人）：自分の職制（主・兼務。アーカイブを除く）の職制 PL と、
 *   自分がメンバーか主のプロジェクト
 * - メンバー：自分がメンバーか主のプロジェクトだけ
 * プロジェクトはアーカイブしたもの・今の期の始まりより前に終わったものを除く。
 * 選べるかは本人（シートの持ち主）の役割で決める（見ている人の役割ではない）。
 */
import type { MemberRole, ProjectStatus } from "@/db/schema";
import type { PlanAchievement } from "./score";
import { goalLinkKey, type GoalLink } from "./sheet";

/** 人を率いる人か：役割が職制長・上長か、だれかの上長（members.lead_member_id が自分の人がいる）。 */
export function isGoalLeader(role: MemberRole, hasSubordinates: boolean): boolean {
  return role === "chief" || role === "lead" || hasSubordinates;
}

export type LinkChoiceShokuseiIn = { id: number; name: string; archived: boolean };
export type LinkChoiceProjectIn = {
  id: number;
  name: string;
  status: ProjectStatus;
  archivedAt: Date | string | null;
  /** 'YYYY-MM-DD'。null = 終わりが未定。 */
  endDate: string | null;
  ownerMemberId: number | null;
  memberIds: readonly number[];
};

export type LinkChoices = {
  /** 職制 PL（人を率いる人だけ。メンバーは空）。 */
  shokusei: { id: number; name: string }[];
  projects: { id: number; name: string }[];
};

export function goalLinkChoices(input: {
  subjectId: number;
  leader: boolean;
  /** 本人の職制（主・兼務）。 */
  shokusei: readonly LinkChoiceShokuseiIn[];
  /** 候補のプロジェクト（ここでメンバーか主か・アーカイブ・終わりを確かめる）。 */
  projects: readonly LinkChoiceProjectIn[];
  /** 今の期の始まりの日（'YYYY-MM-DD'）。 */
  periodStart: string;
}): LinkChoices {
  const shokusei = input.leader ? input.shokusei.filter((s) => !s.archived).map((s) => ({ id: s.id, name: s.name })) : [];
  const projects = input.projects
    .filter(
      (p) =>
        (p.ownerMemberId === input.subjectId || p.memberIds.includes(input.subjectId)) &&
        p.status !== "archived" &&
        p.archivedAt === null &&
        (p.endDate === null || p.endDate >= input.periodStart),
    )
    .map((p) => ({ id: p.id, name: p.name }));
  return { shokusei, projects };
}

/** そのつなぐ先が選べるか（null = 選ばない は常に選べる）。 */
export function linkAllowed(link: GoalLink, choices: LinkChoices): boolean {
  if (link === null) return true;
  return link.kind === "shokusei"
    ? choices.shokusei.some((s) => s.id === link.shokuseiId)
    : choices.projects.some((p) => p.id === link.projectId);
}

/**
 * 保存で弾く行（0 始まりの番号）：選べないつなぐ先を新しく付けた行。
 * 今の値と同じつなぐ先（あとで選べなくなったもの。プロジェクトのアーカイブなど）はそのまま残せる。
 */
export function rejectedLinkRows(incoming: readonly GoalLink[], stored: readonly GoalLink[], choices: LinkChoices): number[] {
  const out: number[] = [];
  incoming.forEach((link, i) => {
    if (link === null || linkAllowed(link, choices)) return;
    if (goalLinkKey(link) === goalLinkKey(stored[i] ?? null)) return;
    out.push(i);
  });
  return out;
}

// ─── 画面に渡す形（サーバが見ている人の権限で作る。円は見られるときだけ入る） ───────────────

/** つないだ先の今の数字（SMART 目標の下に出す）。selectable = 本人が今も選べるか（false なら「選べなくなった項目」）。 */
export type GoalLinkView =
  | { kind: "none" }
  | {
      kind: "shokusei";
      selectable: boolean;
      name: string;
      achievement: PlanAchievement;
      /** 前年同期比（%）。出せなければ null。 */
      growthPct: number | null;
      /** 円。見ている人が cost.viewTotal でないときは null。 */
      planProfit: number | null;
      actualProfit: number | null;
    }
  | {
      kind: "project";
      selectable: boolean;
      id: number;
      name: string;
      /** 見ている人が project.view か（true ならプロジェクトのページへのリンクにする）。 */
      canOpen: boolean;
      kgi: string | null;
      kgiResult: string | null;
      /** タスクの KPI 達成率（0〜1）。判定済みが無ければ null。 */
      kpiRate: number | null;
      kpiJudged: number;
    }
  /** 見られない非公開プロジェクト（名前も KGI も出さない）。 */
  | { kind: "hiddenProject"; selectable: boolean }
  /** つないだ先が見つからない（消えた職制・プロジェクト）。 */
  | { kind: "missing"; selectable: boolean };

/** 採点の目安（③ 所属部署の成長度・④ 個人KPI達成度・ボーナス ④ 部署KPI達成）。どれも保存しない。 */
export type GoalHints = {
  /** 主の職制。無ければ null（③ と ボーナス ④ は出せない）。 */
  shokuseiName: string | null;
  growth: {
    pct: number | null;
    band: 1 | 2 | 3 | 4 | 5 | null;
    /** 円。見ている人が cost.viewTotal でないときは null。 */
    currentProfit: number | null;
    lastYearProfit: number | null;
  } | null;
  deptKpi: { achievement: PlanAchievement; planProfit: number | null; actualProfit: number | null } | null;
  personalKpi: { rate: number | null; judged: number };
};
