/**
 * バックアップ用に全データを読む（server only）。現場フォームのトークンは読まない（backupSheets も出さない）。
 */
import "server-only";
import { asc, eq } from "drizzle-orm";
import { db, schema } from "@/db/client";
import type { BackupInput } from "./backup";
import { loadTasks } from "./task-queries";

export async function loadBackupInput(): Promise<BackupInput> {
  const C = schema.hrCases;
  const T = schema.hrCaseTasks;
  const P = schema.hrPeople;
  const A = schema.hrAccounts;
  const S = schema.hrServices;
  const AS = schema.hrAssets;
  const [cases, taskStates, rows, people, accounts, assets] = await Promise.all([
    db.select().from(C).orderBy(asc(C.id)),
    db.select({ caseId: T.caseId, status: T.status, dueDate: T.dueDate }).from(T),
    loadTasks(undefined),
    db.select().from(P).orderBy(asc(P.id)),
    db
      .select({ a: A, service: S, personName: P.name, personStatus: P.status })
      .from(A)
      .innerJoin(S, eq(S.id, A.serviceId))
      .leftJoin(P, eq(P.id, A.personId))
      .orderBy(asc(S.sortOrder), asc(S.id), asc(A.id)),
    db.select({ x: AS, personName: P.name }).from(AS).leftJoin(P, eq(P.id, AS.personId)).orderBy(asc(AS.category), asc(AS.id)),
  ]);
  return {
    cases: cases.map((c) => ({ ...c, tasks: taskStates.filter((t) => t.caseId === c.id) })),
    tasks: rows.map((r) => ({ ...r.t, caseKind: r.c.kind, caseName: r.c.name, caseStatus: r.c.status, teamName: r.teamName, assigneeName: r.assigneeName, doneByName: r.doneByName })),
    people,
    accounts: accounts.map((r) => ({ ...r.a, service: r.service, person: r.personName !== null && r.personStatus !== null ? { name: r.personName, status: r.personStatus } : null })),
    assets: assets.map((r) => ({ ...r.x, person: r.personName !== null ? { name: r.personName } : null })),
  };
}
