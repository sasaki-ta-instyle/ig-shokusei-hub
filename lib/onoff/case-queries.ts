/**
 * 案件まわりの読み込み（server only）。
 */
import "server-only";
import { and, asc, eq, exists, inArray, sql } from "drizzle-orm";
import { db, schema } from "@/db/client";
import { crRows } from "./cr-sheet";
import type { Q } from "./store";

const S = schema.hrServices;
const TT = schema.hrTaskTemplates;

/** 入社で「作るアカウント」に出すサービス（使っている・手順を自動で作る・作成のひな形が使える状態）。 */
export function loadCreatableServices(q: Q = db) {
  return q
    .select({ id: S.id, name: S.name, employments: S.employments, companies: S.companies })
    .from(S)
    .where(
      and(
        eq(S.active, true),
        eq(S.autoTasks, true),
        exists(q.select({ x: sql`1` }).from(TT).where(and(eq(TT.serviceId, S.id), eq(TT.serviceAction, "CREATE"), eq(TT.active, true)))),
      ),
    )
    .orderBy(asc(S.sortOrder), asc(S.id));
}

export function loadAccountSets(q: Q = db) {
  const T = schema.hrAccountSets;
  return q.select({ id: T.id, name: T.name, serviceIds: T.serviceIds }).from(T).orderBy(asc(T.sortOrder), asc(T.name));
}

/** 名刺・マグネットの一覧の元（入社の案件。進行中、includeDone なら完了も。入社日順）。 */
export async function loadCrSheet(includeDone: boolean, q: Q = db) {
  const C = schema.hrCases;
  const T = schema.hrCaseTasks;
  const cases = await q
    .select()
    .from(C)
    .where(and(eq(C.kind, "JOIN"), includeDone ? inArray(C.status, ["ACTIVE", "DONE"]) : eq(C.status, "ACTIVE")))
    .orderBy(sql`${C.joinDate} asc nulls last`, asc(C.id));
  const tasks = cases.length
    ? await q.select({ caseId: T.caseId, title: T.title, status: T.status, dueDate: T.dueDate }).from(T).where(inArray(T.caseId, cases.map((c) => c.id))).orderBy(asc(T.id))
    : [];
  return crRows(cases.map((c) => ({ c, tasks: tasks.filter((t) => t.caseId === c.id) })));
}
