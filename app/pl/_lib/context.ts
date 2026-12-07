/**
 * PL の「職制」と「期」を決める（ページ・CSV・Action で共通）。
 * 選べるのは pl.view が通る職制だけ。指定された職制が権限外なら 403。1 つも無ければ 403（職制に属していない人）。
 */
import "server-only";
import { forbidden, redirect } from "next/navigation";
import { and, asc, eq, isNull } from "drizzle-orm";
import { db, schema } from "@/db/client";
import { assertCan, can, type Actor } from "@/lib/authz";
import { parsePlanSnapshot } from "@/lib/pl";
import { BadParam, parseIdParam } from "@/app/ledger/_lib/context";

export { BadParam };

export type PlContext = {
  periods: (typeof schema.periods.$inferSelect)[];
  period: typeof schema.periods.$inferSelect;
  shokuseiList: { id: number; code: string; name: string }[];
  shokusei: { id: number; code: string; name: string };
};

export async function resolvePlContext(
  actor: Actor,
  params: { shokusei?: string | string[] | null; period?: string | string[] | null; redirectIfNone?: boolean },
): Promise<PlContext | null> {
  const all = await db
    .select({ id: schema.shokusei.id, code: schema.shokusei.code, name: schema.shokusei.name })
    .from(schema.shokusei)
    .where(isNull(schema.shokusei.archivedAt))
    .orderBy(asc(schema.shokusei.sortOrder), asc(schema.shokusei.id));
  const shokuseiList = all.filter((s) => can(actor, "pl.view", { shokuseiId: s.id }));
  if (shokuseiList.length === 0) {
    if (params.redirectIfNone) redirect("/pl/all"); // 職制に属していない人は全職制の要約へ（ページだけ。CSV は 403）
    forbidden();
  }

  const sid = parseIdParam(params.shokusei);
  const periodId = parseIdParam(params.period);
  if (sid === "invalid" || periodId === "invalid") throw new BadParam("職制か期の指定が正しくありません");

  const shokusei = shokuseiList.find((s) => s.id === (sid ?? actor.primaryShokuseiId)) ?? (sid === null ? shokuseiList[0] : undefined);
  if (!shokusei) {
    // 権限外の職制を指定した → 403。存在しない職制 → 400
    if (sid !== null && all.some((s) => s.id === sid)) assertCan(actor, "pl.view", { shokuseiId: sid });
    throw new BadParam("職制が見つかりません");
  }
  assertCan(actor, "pl.view", { shokuseiId: shokusei.id });

  const periods = await db.select().from(schema.periods).orderBy(asc(schema.periods.startDate));
  const period =
    periodId !== null ? periods.find((p) => p.id === periodId) : (periods.find((p) => p.isCurrent) ?? periods[periods.length - 1]);
  if (!period) {
    if (periodId !== null) throw new BadParam("期が見つかりません");
    return null;
  }
  return { periods, period, shokuseiList, shokusei };
}

/** 職制×期の確定済み計画。無い・形が壊れていれば null。 */
export async function getPlanSnapshot(shokuseiId: number, periodId: number) {
  const [row] = await db
    .select()
    .from(schema.planSnapshots)
    .where(and(eq(schema.planSnapshots.shokuseiId, shokuseiId), eq(schema.planSnapshots.periodId, periodId)));
  if (!row) return null;
  return { snapshot: parsePlanSnapshot(row.data), createdAt: row.createdAt, createdBy: row.createdBy };
}
