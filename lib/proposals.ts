/**
 * プロジェクトの提案（純関数。docs/spec.md §2 project_proposals・§3・§5 /db/[code] の提案のタブ・§10）。
 *
 * プロジェクトを作れないメンバーが「こういう仕事を始めたい」を自分の職制に出し、職制長・上長が
 * 「始める」（同じ中身でプロジェクトを作る。主は提案した人）か「見送る」（理由が要る）で返す。
 * 返事待ちのあいだは、提案した人が直す・取り下げる。
 */
import type { ProposalStatus } from "@/db/schema";
import { addDays } from "@/lib/onoff/dates";
import type { NotifyDayFn } from "@/lib/notify/reminder";
import { assertNever } from "@/lib/order-response";

export const PROPOSAL_STATUS_LABEL: Record<ProposalStatus, string> = {
  pending: "返事待ち",
  approved: "始めた",
  declined: "見送り",
  withdrawn: "取り下げ",
};

export function proposalTone(s: ProposalStatus): "warning" | "success" | "default" | "muted" {
  switch (s) {
    case "pending":
      return "warning";
    case "approved":
      return "success";
    case "declined":
      return "default";
    case "withdrawn":
      return "muted";
    default:
      return assertNever(s);
  }
}

/** 一覧の並び：返事待ち → 決まったもの（新しい順）。 */
export function proposalRank(s: ProposalStatus): number {
  switch (s) {
    case "pending":
      return 0;
    case "approved":
    case "declined":
      return 1;
    case "withdrawn":
      return 2;
    default:
      return assertNever(s);
  }
}

/**
 * 「始める」で作るプロジェクトの行（職制 DB の新規作成と同じ insertProject に渡す形）。
 * 職制は提案先、中身は職制長・上長が整えたもの（fields）、ステータスは未着手、主・作った人・メンバーは提案した人。
 */
export function projectFromProposal<F extends { name: string }>(
  proposal: { shokuseiId: number; proposedBy: number },
  fields: F,
): F & {
  shokuseiId: number;
  status: "todo";
  startDate: null;
  endDate: null;
  createdBy: number;
  ownerMemberId: number;
  memberIds: number[];
} {
  return {
    ...fields,
    shokuseiId: proposal.shokuseiId,
    status: "todo",
    startDate: null,
    endDate: null,
    createdBy: proposal.proposedBy,
    ownerMemberId: proposal.proposedBy,
    memberIds: [proposal.proposedBy],
  };
}

/** 返事待ちの提案を職制長・上長に「期限切れ」として知らせ始める営業日の数（出した日の翌営業日から数えて、この日数を過ぎたら）。 */
export const PROPOSAL_REPLY_BUSINESS_DAYS = 5;

/** その状態から直す・取り下げる・返事ができるか（返事待ちだけ）。 */
export function isOpenProposal(s: ProposalStatus): boolean {
  return s === "pending";
}

/** 今日より前の、いちばん近い送る日。 */
export function previousNotifyDay(today: Date, isDay: NotifyDayFn): Date {
  for (let i = 1; i <= 60; i++) {
    const d = addDays(today, -i);
    if (isDay(d)) return d;
  }
  throw new Error("previousNotifyDay: 60 日前まで送る日がありません");
}

/**
 * 提案した人に返事（始めた・見送り）を知らせる範囲：前の送る日 〜 昨日（どちらも含む）。
 * 送る日ごとに前の送る日からの分を受け持つので、休みの日の返事も含めて 1 回ずつ届く（今日の返事は次の送る日）。
 */
export function decisionWindow(today: Date, isDay: NotifyDayFn): { from: Date; to: Date } {
  return { from: previousNotifyDay(today, isDay), to: addDays(today, -1) };
}

export function inDecisionWindow(decidedOn: Date, today: Date, isDay: NotifyDayFn): boolean {
  const { from, to } = decisionWindow(today, isDay);
  return decidedOn >= from && decidedOn <= to;
}
