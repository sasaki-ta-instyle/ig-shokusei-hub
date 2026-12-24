/**
 * 手順の読み込み（server only）。今週やること・案件のページで使う。
 * 担当者・完了した人は職制ハブのメンバー（members）。
 */
import "server-only";
import { and, asc, eq, inArray, isNull, not, or, sql, type SQL } from "drizzle-orm";
import { activeEmployees } from "@/lib/members/scope";
import { alias } from "drizzle-orm/pg-core";
import { db, schema } from "@/db/client";
import { handleOf } from "@/lib/talent/handle";
import { isHubKey } from "./options";
import type { TaskWithRels } from "./task-view";
import type { Q } from "./store";

const T = schema.hrCaseTasks;
const C = schema.hrCases;
const M = schema.members;
const assignee = alias(schema.members, "assignee");
const doneBy = alias(schema.members, "done_by");

/** 手順と、その案件・担当区分・担当者・完了した人の名前。並びは 期日（空は後ろ）→ 案件 → 並び順。 */
export async function loadTasks(where: SQL | undefined, q: Q = db): Promise<TaskWithRels[]> {
  const rows = await q
    .select({ t: T, c: C, teamName: schema.hrTeams.name, assigneeName: assignee.name, doneByName: doneBy.name })
    .from(T)
    .innerJoin(C, eq(C.id, T.caseId))
    .innerJoin(schema.hrTeams, eq(schema.hrTeams.id, T.teamId))
    .leftJoin(assignee, eq(assignee.id, T.assigneeId))
    .leftJoin(doneBy, eq(doneBy.id, T.doneById))
    .where(where)
    .orderBy(sql`${T.dueDate} asc nulls last`, asc(T.caseId), asc(T.sortOrder), asc(T.id));
  return rows;
}

/** 今週やることの「自分の担当」：自分が担当、または担当者未定で自分の入っている担当区分の手順。 */
export function mineCondition(memberId: number): SQL {
  return or(
    eq(T.assigneeId, memberId),
    and(
      isNull(T.assigneeId),
      sql`${T.teamId} in (select ${schema.hrTeamMembers.teamId} from ${schema.hrTeamMembers} where ${schema.hrTeamMembers.memberId} = ${memberId})`,
    ),
  )!;
}

/**
 * 入退社を使えるメンバー（担当者・担当区分の候補）。lib/authz の onoff.use と同じ線：管理者か「労務・総務」の印のある人。
 * オーナーは外す（オーナーの見え方では使えないため）。在籍中だけ。
 */
export function loadOnoffMembers(q: Q = db) {
  return q
    .select({ id: M.id, name: M.name })
    .from(M)
    .where(and(isNull(M.archivedAt), not(M.isOwner), or(eq(M.isAdmin, true), eq(M.isBackoffice, true))))
    .orderBy(asc(M.sortOrder), asc(M.id));
}

/** 職制ハブの手順（登録・アーカイブ）に、社員台帳でひも付いたメンバーを付ける。 */
export async function attachHubMembers(rows: TaskWithRels[], q: Q = db): Promise<TaskWithRels[]> {
  const personIds = [...new Set(rows.filter((r) => isHubKey(r.t.inputKey) && r.c.personId).map((r) => r.c.personId!))];
  if (!personIds.length) return rows;
  const P = schema.hrPeople;
  const linked = await q
    .select({ personId: P.id, id: M.id, name: M.name, email: M.email, archivedAt: M.archivedAt })
    .from(P)
    .innerJoin(M, eq(M.id, P.memberId))
    .where(inArray(P.id, personIds));
  const byPerson = new Map(linked.map((x) => [x.personId, { id: x.id, name: x.name, handle: handleOf(x.email), archived: x.archivedAt !== null }]));
  return rows.map((r) => (isHubKey(r.t.inputKey) ? { ...r, hubMember: (r.c.personId && byPerson.get(r.c.personId)) || null } : r));
}

/** 社員にひも付いた職制ハブのメンバー（いなければ null）。 */
export async function linkedMemberOf(q: Q, personId: number | null): Promise<{ id: number; archived: boolean } | null> {
  if (!personId) return null;
  const [r] = await q
    .select({ id: M.id, archivedAt: M.archivedAt })
    .from(schema.hrPeople)
    .innerJoin(M, eq(M.id, schema.hrPeople.memberId))
    .where(eq(schema.hrPeople.id, personId));
  return r ? { id: r.id, archived: r.archivedAt !== null } : null;
}

export type HubOptions = { shokusei: { id: number; name: string }[]; leads: { id: number; name: string }[] };

/** 「職制ハブに登録する」の選択肢（アーカイブしていない職制と、上長に選べる在籍中のメンバー）。 */
export async function loadHubOptions(q: Q = db): Promise<HubOptions> {
  const S = schema.shokusei;
  const [shokusei, leads] = await Promise.all([
    q.select({ id: S.id, name: S.name }).from(S).where(isNull(S.archivedAt)).orderBy(asc(S.sortOrder), asc(S.id)),
    q.select({ id: M.id, name: M.name }).from(M).where(and(activeEmployees(), not(M.isOwner))).orderBy(asc(M.sortOrder), asc(M.id)),
  ]);
  return { shokusei, leads };
}
