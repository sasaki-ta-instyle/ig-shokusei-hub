/**
 * 入退社の CSV 出力（server only）。API ルート（app/api/onoff/**）から呼ぶ。ファイル名は ig-onoff と同じ。
 */
import "server-only";
import { asc, eq } from "drizzle-orm";
import { db, schema } from "@/db/client";
import { readMatrixFilter } from "./account-matrix";
import { matrixRows } from "./account-matrix-csv";
import { accountRows } from "./accounts-csv";
import { ASSET_CATEGORIES, assetRows } from "./assets";
import { contractCsv } from "./contracts";
import { csvResponse } from "./csv";
import { isoDate, todayJst } from "./dates";
import { peopleRows } from "./people-csv";
import { loadAccountMatrix, loadContractRows } from "./queries";

const today = () => isoDate(todayJst());
const A = schema.hrAccounts;
const S = schema.hrServices;
const P = schema.hrPeople;
const T = schema.hrAssets;

/** 社員一覧（全員）＋アカウントの列。 */
export async function peopleCsv(): Promise<Response> {
  const { services, rows } = await loadAccountMatrix({ status: "all", company: "", q: "", onlyWithAccounts: false });
  return csvResponse(peopleRows(services, rows), `社員一覧_${today()}.csv`);
}

/** アカウント一覧（service を渡せばそのサービスだけ。知らない id は null）。 */
export async function accountsCsv(serviceId: number | null): Promise<Response | null> {
  let name = "全サービス";
  if (serviceId !== null) {
    const [s] = await db.select({ name: S.name }).from(S).where(eq(S.id, serviceId));
    if (!s) return null;
    name = s.name;
  }
  const rows = await db
    .select({ a: A, service: S, person: { name: P.name, status: P.status } })
    .from(A)
    .innerJoin(S, eq(S.id, A.serviceId))
    .leftJoin(P, eq(P.id, A.personId))
    .where(serviceId !== null ? eq(A.serviceId, serviceId) : undefined)
    .orderBy(asc(S.sortOrder), asc(A.status), asc(A.displayName), asc(A.id));
  return csvResponse(
    accountRows(rows.map((r) => ({ ...r.a, service: r.service, person: r.person }))),
    `アカウント一覧_${name}_${today()}.csv`,
  );
}

/** 人ごとの表（画面と同じ絞り込み）。 */
export async function accountMatrixCsv(sp: Record<string, string | string[] | undefined>): Promise<Response> {
  const { services, rows } = await loadAccountMatrix(readMatrixFilter(sp));
  return csvResponse(matrixRows(services, rows), `アカウント一覧_人ごと_${today()}.csv`);
}

/** 貸与物（c で種別を絞る。知らない種別は null）。 */
export async function assetsCsv(category: string | null): Promise<Response | null> {
  if (category !== null && !(ASSET_CATEGORIES as readonly string[]).includes(category)) return null;
  const rows = await db
    .select({ a: T, person: { name: P.name } })
    .from(T)
    .leftJoin(P, eq(P.id, T.personId))
    .where(category !== null ? eq(T.category, category) : undefined)
    .orderBy(asc(T.category), asc(T.assetNo), asc(T.id));
  return csvResponse(
    assetRows(rows.map((r) => ({ ...r.a, person: r.person }))),
    `貸与物_${category ?? "すべて"}_${today()}.csv`,
  );
}

/** 契約ごとの一覧。 */
export async function contractsCsv(): Promise<Response> {
  return csvResponse(contractCsv(await loadContractRows(todayJst())), `契約一覧_${today()}.csv`);
}
