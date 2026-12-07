/**
 * 台帳の「期」と「対象メンバー」を決める（ページと CSV で共通）。
 * 対象に選べるのは ledger.view が通るメンバーだけ。指定されたメンバーが権限外なら 403（assertCan）。
 */
import "server-only";
import { asc } from "drizzle-orm";
import { db, schema } from "@/db/client";
import { assertCan, can, type Actor } from "@/lib/authz";
import { loadMemberRefs, type MemberWithRef } from "@/app/log/_lib/member-ref";

export type LedgerContext = {
  periods: (typeof schema.periods.$inferSelect)[];
  period: typeof schema.periods.$inferSelect;
  /** 選べるメンバー（権限内だけ。member は自分だけ）。 */
  members: MemberWithRef[];
  target: MemberWithRef;
};

/** 'id' の形の文字列だけを数に。形が違えば null（未知の値）。 */
export function parseIdParam(v: string | string[] | undefined | null): number | null | "invalid" {
  if (v === undefined || v === null || v === "") return null;
  if (typeof v !== "string" || !/^\d{1,9}$/.test(v) || Number(v) <= 0) return "invalid";
  return Number(v);
}

export class BadParam extends Error {}

export async function resolveLedgerContext(
  actor: Actor,
  params: { period?: string | string[] | null; member?: string | string[] | null },
): Promise<LedgerContext | null> {
  const periodId = parseIdParam(params.period);
  const memberId = parseIdParam(params.member);
  if (periodId === "invalid" || memberId === "invalid") throw new BadParam("期かメンバーの指定が正しくありません");

  const periods = await db.select().from(schema.periods).orderBy(asc(schema.periods.startDate));
  const period =
    periodId !== null
      ? periods.find((p) => p.id === periodId)
      : (periods.find((p) => p.isCurrent) ?? periods[periods.length - 1]);
  if (!period) {
    if (periodId !== null) throw new BadParam("期が見つかりません");
    return null;
  }

  const all = await loadMemberRefs();
  const members = all.filter((m) => (!m.archived || m.id === actor.id) && can(actor, "ledger.view", m.ref));
  const wanted = memberId ?? actor.id;
  const target = all.find((m) => m.id === wanted);
  if (!target) throw new BadParam("メンバーが見つかりません");
  assertCan(actor, "ledger.view", target.ref); // 権限外のメンバーは 403
  return { periods, period, members, target };
}
