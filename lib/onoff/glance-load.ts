/**
 * 社員ごとの一目の集計を読む（server only）。集計の形は lib/onoff/glance.ts。
 */
import "server-only";
import { and, asc, count, eq, inArray, ne } from "drizzle-orm";
import { db, schema } from "@/db/client";
import { handleOf } from "@/lib/talent/handle";
import { HELD_STATUSES } from "./assets";
import { caseGlance, type PersonGlance } from "./glance";
import type { Q } from "./store";

export async function loadPersonGlance(personIds: readonly number[], q: Q = db): Promise<Map<number, PersonGlance>> {
  const out = new Map<number, PersonGlance>();
  if (!personIds.length) return out;
  const ids = [...new Set(personIds)];
  const P = schema.hrPeople;
  const M = schema.members;
  const A = schema.hrAccounts;
  const AS = schema.hrAssets;
  const C = schema.hrCases;
  const T = schema.hrCaseTasks;
  const [members, accounts, assets, cases] = await Promise.all([
    q.select({ personId: P.id, id: M.id, name: M.name, email: M.email, archivedAt: M.archivedAt }).from(P).innerJoin(M, eq(M.id, P.memberId)).where(inArray(P.id, ids)),
    q.select({ personId: A.personId, n: count() }).from(A).where(and(inArray(A.personId, ids), ne(A.status, "DELETED"))).groupBy(A.personId),
    q.select({ personId: AS.personId, n: count() }).from(AS).where(and(inArray(AS.personId, ids), inArray(AS.status, [...HELD_STATUSES]))).groupBy(AS.personId),
    q.select({ id: C.id, personId: C.personId, kind: C.kind }).from(C).where(and(inArray(C.personId, ids), eq(C.status, "ACTIVE"))).orderBy(asc(C.createdAt), asc(C.id)),
  ]);
  const tasks = cases.length ? await q.select({ caseId: T.caseId, status: T.status, dueDate: T.dueDate }).from(T).where(inArray(T.caseId, cases.map((c) => c.id))) : [];
  const get = (id: number) => {
    let g = out.get(id);
    if (!g) out.set(id, (g = { member: null, accounts: 0, assets: 0, openCase: null }));
    return g;
  };
  for (const m of members) get(m.personId).member = { id: m.id, name: m.name, handle: handleOf(m.email), archived: m.archivedAt !== null };
  for (const a of accounts) if (a.personId) get(a.personId).accounts = a.n;
  for (const a of assets) if (a.personId) get(a.personId).assets = a.n;
  for (const c of cases) {
    if (!c.personId) continue;
    const g = get(c.personId);
    if (!g.openCase) g.openCase = caseGlance(c, tasks.filter((t) => t.caseId === c.id));
  }
  return out;
}
