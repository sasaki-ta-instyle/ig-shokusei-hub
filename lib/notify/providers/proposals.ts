/**
 * プロジェクトの提案（lib/proposals.ts）。2 つの節に分ける。
 *
 * 返事待ちの提案（提案先の職制の職制長・上長へ）：出した日の翌営業日から数えて 5 営業日までは毎朝、過ぎたら「期限切れ N日」。
 * 提案の返事（提案した人へ）：始めた・見送り（理由付き）。返事の日が「前の送る日 〜 昨日」のものを 1 回だけ（decisionWindow。休みの日の返事も次の送る日に届く）。
 * 提案はプロジェクトではない（非公開の線は無い）。見てよいのは本人と返事をする人なので、宛先もその人たちだけ。
 */
import { and, eq, gte, inArray, lte } from "drizzle-orm";
import type { ProposalStatus } from "@/db/schema";
import { daysUntil, fmtDate, isoDate, parseDate } from "@/lib/onoff/dates";
import { todayIso } from "@/lib/dates";
import { replyDueDate } from "@/lib/order-response";
import { PROPOSAL_REPLY_BUSINESS_DAYS, decisionWindow, inDecisionWindow } from "@/lib/proposals";
import type { DigestItem, DigestProvider, NotifyMember } from "../digest";
import { proposalDeciderRecipients } from "../recipients";
import type { DueStage, NotifyDayFn } from "../reminder";

export type NotifyProposal = {
  id: number;
  name: string;
  shokuseiId: number;
  status: ProposalStatus;
  proposedBy: number;
  proposedOn: Date;
  decidedOn: Date | null;
  declineReason: string | null;
  projectId: number | null;
};

const pad = (n: number) => String(n).padStart(9, "0");

export function proposalInItems(
  proposals: readonly NotifyProposal[],
  members: readonly NotifyMember[],
  today: Date,
  isDay: NotifyDayFn,
  url: (path: string) => string,
  shokuseiCode: (id: number) => string,
): DigestItem[] {
  const nameOf = new Map(members.map((m) => [m.id, m.name]));
  const out: DigestItem[] = [];
  for (const p of proposals) {
    if (p.status !== "pending") continue;
    const due = replyDueDate(p.proposedOn, isDay, PROPOSAL_REPLY_BUSINESS_DAYS);
    const stage: DueStage = today > due ? { kind: "overdue", days: daysUntil(today, due) } : { kind: "open" };
    const line = `${p.name}　${nameOf.get(p.proposedBy) ?? "—"}・${fmtDate(p.proposedOn)}に提案`;
    for (const id of proposalDeciderRecipients(p.shokuseiId, members)) {
      if (id === p.proposedBy) continue;
      out.push({
        recipientMemberId: id,
        key: `proposal:${p.id}`,
        line,
        url: url(`/db/${shokuseiCode(p.shokuseiId)}?tab=proposals`),
        stage,
        sortKey: `${isoDate(p.proposedOn)}#${pad(p.id)}`,
      });
    }
  }
  return out;
}

export function proposalOutItems(
  proposals: readonly NotifyProposal[],
  today: Date,
  isDay: NotifyDayFn,
  url: (path: string) => string,
  shokuseiCode: (id: number) => string,
): DigestItem[] {
  const out: DigestItem[] = [];
  for (const p of proposals) {
    if (!p.decidedOn || !inDecisionWindow(p.decidedOn, today, isDay)) continue;
    let line: string;
    let path: string;
    if (p.status === "approved") {
      line = `始まった：${p.name}`;
      path = p.projectId !== null ? `/p/${p.projectId}` : `/db/${shokuseiCode(p.shokuseiId)}?tab=proposals`;
    } else if (p.status === "declined") {
      line = `見送られた：${p.name}（理由：${p.declineReason ?? ""}）`;
      path = `/db/${shokuseiCode(p.shokuseiId)}?tab=proposals`;
    } else {
      continue;
    }
    out.push({ recipientMemberId: p.proposedBy, key: `proposal:${p.id}`, line, url: url(path), stage: { kind: "open" }, sortKey: `${isoDate(p.decidedOn)}#${pad(p.id)}` });
  }
  return out;
}

async function loadShokuseiCodes() {
  const { db, schema } = await import("@/db/client");
  const rows = await db.select({ id: schema.shokusei.id, code: schema.shokusei.code }).from(schema.shokusei);
  const codes = new Map(rows.map((r) => [r.id, r.code]));
  return (id: number) => codes.get(id) ?? "";
}

function toNotify(r: {
  id: number;
  name: string;
  shokuseiId: number;
  status: ProposalStatus;
  proposedBy: number;
  createdAt: Date;
  decidedAt: string | null;
  declineReason: string | null;
  projectId: number | null;
}): NotifyProposal {
  // 出した日は日本時間の日付
  const proposedOn = parseDate(todayIso(r.createdAt));
  if (!proposedOn) throw new Error(`notify proposals: proposal ${r.id} の出した日が読めません`);
  return { ...r, proposedOn, decidedOn: parseDate(r.decidedAt) };
}

export const proposalsInProvider: DigestProvider = {
  key: "proposals_in",
  title: "返事待ちの提案",
  async collect(ctx) {
    const { db, schema } = await import("@/db/client");
    const P = schema.projectProposals;
    const rows = await db.select().from(P).where(eq(P.status, "pending"));
    return proposalInItems(rows.map(toNotify), ctx.members, ctx.today, ctx.isNotifyDay, ctx.url, await loadShokuseiCodes());
  },
};

export const proposalsOutProvider: DigestProvider = {
  key: "proposals_out",
  title: "提案の返事",
  async collect(ctx) {
    const { db, schema } = await import("@/db/client");
    const P = schema.projectProposals;
    const w = decisionWindow(ctx.today, ctx.isNotifyDay);
    const rows = await db
      .select()
      .from(P)
      .where(and(inArray(P.status, ["approved", "declined"]), gte(P.decidedAt, isoDate(w.from)), lte(P.decidedAt, isoDate(w.to))));
    return proposalOutItems(rows.map(toNotify), ctx.today, ctx.isNotifyDay, ctx.url, await loadShokuseiCodes());
  },
};
