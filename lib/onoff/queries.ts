/**
 * 入退社の読み込み（server only）。画面・CSV・取り込みで同じものを使う。
 */
import "server-only";
import { and, asc, count, desc, eq, isNotNull, isNull, ne, sql } from "drizzle-orm";
import { db, schema } from "@/db/client";
import { buildMatrix, type MatrixFilter } from "./account-matrix";
import { contractRows } from "./contracts";
import type { Q } from "./store";

const P = schema.hrPeople;
const S = schema.hrServices;
const A = schema.hrAccounts;

/**
 * 取り込みに渡す台帳の中身（全サービス・全社員・全アカウント）。
 * トランザクションの中（1 本の接続）で呼ぶので、同時に投げずに順に読む。
 */
export async function loadLedger(q: Q = db) {
  const services = await q.select().from(S).orderBy(asc(S.sortOrder), asc(S.id));
  const people = await q.select().from(P).orderBy(asc(P.id));
  const accounts = await q.select().from(A).orderBy(asc(A.id));
  return { services, people, accounts };
}

/** 人ごとの表（使っているサービスの列）。並びは 在籍状況 → 会社 → フリガナ（空欄は後ろ）。接続プールから同時に読む（トランザクションでは使わない）。 */
export async function loadAccountMatrix(f: MatrixFilter) {
  const q = db;
  const [services, people, live, companies, [{ n: unlinked }]] = await Promise.all([
    q.select().from(S).where(eq(S.active, true)).orderBy(asc(S.sortOrder), asc(S.id)),
    q.select().from(P).orderBy(asc(P.status), sql`${P.company} asc nulls last`, sql`${P.nameKana} asc nulls last`, asc(P.id)),
    q.select({ personId: A.personId, serviceId: A.serviceId, status: A.status }).from(A).where(ne(A.status, "DELETED")),
    q.selectDistinct({ company: P.company }).from(P).where(isNotNull(P.company)).orderBy(asc(P.company)),
    q.select({ n: count() }).from(A).where(and(isNull(A.personId), ne(A.status, "DELETED"))),
  ]);
  return {
    services,
    rows: buildMatrix(services, people, live, f),
    companies: companies.map((c) => c.company).filter((c): c is string => !!c),
    unlinked,
  };
}

/** サービスごと・状態ごとのアカウント数。 */
export async function loadAccountCounts(q: Q = db) {
  const rows = await q.select({ serviceId: A.serviceId, status: A.status, n: count() }).from(A).groupBy(A.serviceId, A.status);
  return (serviceId: number, status: string) => rows.find((r) => r.serviceId === serviceId && r.status === status)?.n ?? 0;
}

/** 契約ごとの一覧（使っているサービス）。接続プールから同時に読む（トランザクションでは使わない）。 */
export async function loadContractRows(today: Date) {
  const q = db;
  const [services, n] = await Promise.all([
    q
      .select({ s: S, team: schema.hrTeams })
      .from(S)
      .innerJoin(schema.hrTeams, eq(schema.hrTeams.id, S.teamId))
      .where(eq(S.active, true))
      .orderBy(asc(S.sortOrder), asc(S.id)),
    loadAccountCounts(q),
  ]);
  return contractRows(services.map((r) => ({ ...r.s, team: r.team })), n, today);
}

/** 担当区分（並び順）。 */
export function loadTeams(q: Q = db) {
  return q.select().from(schema.hrTeams).orderBy(asc(schema.hrTeams.sortOrder), asc(schema.hrTeams.id));
}

/** 変更履歴（新しい順・50 件）。 */
export function loadAuditLogs(where: { personId?: number; serviceId?: number; entity?: string; entityId?: number }, q: Q = db) {
  const L = schema.hrAuditLogs;
  const conds = [
    where.personId !== undefined ? eq(L.personId, where.personId) : undefined,
    where.serviceId !== undefined ? eq(L.serviceId, where.serviceId) : undefined,
    where.entity !== undefined ? eq(L.entity, where.entity) : undefined,
    where.entityId !== undefined ? eq(L.entityId, where.entityId) : undefined,
  ].filter((c) => c !== undefined);
  if (!conds.length) throw new Error("onoff: 履歴の絞り込みがありません");
  return q.select().from(L).where(and(...conds)).orderBy(desc(L.at), desc(L.id)).limit(50);
}

/** 社員の選択肢（在籍 → 退職、フリガナ順）。 */
export function loadPersonOptions(q: Q = db) {
  return q
    .select({ id: P.id, name: P.name, status: P.status, company: P.company })
    .from(P)
    .orderBy(asc(P.status), sql`${P.nameKana} asc nulls last`, asc(P.id));
}
