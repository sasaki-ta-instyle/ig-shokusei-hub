/**
 * 管理画面の表のデータを、覚えている並び（table_sorts）で並べて返す（サーバ専用）。
 * 並べ方の値（getters）はここに置き、表示（tabs/*）と sort_order の振り直し（applyGlobalOrder）で同じものを使う。
 */
import "server-only";
import { asc, eq, sql } from "drizzle-orm";
import { db, schema } from "@/db/client";
import { BUSINESS_TYPES } from "@/lib/master-labels";
import {
  GLOBAL_ORDER_TABLES,
  parseSort,
  sortRows,
  type AdminTable,
  type SortSpec,
  type SortValue,
} from "@/lib/table-sort";

type Getters<R> = Record<string, (row: R) => SortValue>;
type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
/** 読み取りに使う接続。ロック中（withSortLock）はそのトランザクションで読む（プールを余計に使わない）。 */
type Q = typeof db | Tx;

export async function getSort(table: AdminTable, q: Q = db): Promise<SortSpec> {
  const [row] = await q.select().from(schema.tableSorts).where(eq(schema.tableSorts.tableKey, table)).limit(1);
  return parseSort(table, row);
}

/** 期の指定が無いとき（サイドバーからの追加など）は「今の期」→ 最新の期。 */
async function defaultPeriodId(q: Q = db): Promise<number | null> {
  const [p] = await q
    .select({ id: schema.periods.id })
    .from(schema.periods)
    .orderBy(sql`${schema.periods.isCurrent} desc`, sql`${schema.periods.startDate} desc`)
    .limit(1);
  return p?.id ?? null;
}

// ─── 期 ──
export async function loadPeriodsSorted() {
  const [rows, sort] = await Promise.all([db.select().from(schema.periods).orderBy(asc(schema.periods.startDate)), getSort("periods")]);
  const getters: Getters<(typeof rows)[number]> = {
    code: (r) => r.code,
    label: (r) => r.label,
    startDate: (r) => r.startDate,
    endDate: (r) => r.endDate,
    isCurrent: (r) => r.isCurrent,
  };
  return { rows: sortRows(rows, getters, sort), sort };
}

// ─── 職制と単価 ──
export async function loadShokuseiSorted(periodId: number | null, q: Q = db) {
  const [list, rates, sort] = await Promise.all([
    q.select().from(schema.shokusei).orderBy(asc(schema.shokusei.sortOrder), asc(schema.shokusei.id)),
    periodId === null ? Promise.resolve([]) : q.select().from(schema.shokuseiRates).where(eq(schema.shokuseiRates.periodId, periodId)),
    getSort("shokusei", q),
  ]);
  const rows = list.map((s) => {
    const rate = rates.find((r) => r.shokuseiId === s.id);
    return { ...s, hourlyRate: rate?.hourlyRate ?? null };
  });
  const getters: Getters<(typeof rows)[number]> = {
    code: (r) => r.code,
    name: (r) => r.name,
    hourlyRate: (r) => r.hourlyRate,
    sortOrder: (r) => r.sortOrder,
    archived: (r) => r.archivedAt !== null,
  };
  return { rows: sortRows(rows, getters, sort), sort };
}

// ─── 会社と売上予算 ──
export async function loadCompaniesSorted(periodId: number | null, q: Q = db) {
  const [list, budgets, sort] = await Promise.all([
    q.select().from(schema.companies).orderBy(asc(schema.companies.sortOrder), asc(schema.companies.id)),
    periodId === null ? Promise.resolve([]) : q.select().from(schema.companyBudgets).where(eq(schema.companyBudgets.periodId, periodId)),
    getSort("companies", q),
  ]);
  const rows = list.map((c) => ({ ...c, salesBudget: budgets.find((b) => b.companyId === c.id)?.salesBudget ?? 0 }));
  const getters: Getters<(typeof rows)[number]> = {
    name: (r) => r.name,
    // 業態は選択肢の並び（化粧品・飲食・…）の順
    businessType: (r) => (BUSINESS_TYPES as readonly string[]).indexOf(r.businessType),
    salesBudget: (r) => r.salesBudget,
    sortOrder: (r) => r.sortOrder,
    archived: (r) => r.archivedAt !== null,
  };
  return { rows: sortRows(rows, getters, sort), sort };
}

// ─── ブランド・プロジェクト（並びは固定：会社の並び → ブランドの並び順。見出しでの並べ替えはしない）──
export async function loadBrandsByCompany() {
  return db
    .select({
      id: schema.brands.id,
      companyId: schema.brands.companyId,
      name: schema.brands.name,
      sortOrder: schema.brands.sortOrder,
      archivedAt: schema.brands.archivedAt,
    })
    .from(schema.brands)
    .innerJoin(schema.companies, eq(schema.companies.id, schema.brands.companyId))
    .orderBy(asc(schema.companies.sortOrder), asc(schema.companies.id), asc(schema.brands.sortOrder), asc(schema.brands.id));
}

// ─── 業態比率（行＝職制。並びはこの表だけ。職制の並びは変えない）──
export async function loadRatiosSorted(periodId: number) {
  const [{ rows: shokusei }, ratios, sort] = await Promise.all([
    loadShokuseiSortedByOrder(),
    db.select().from(schema.ratios).where(eq(schema.ratios.periodId, periodId)),
    getSort("ratios"),
  ]);
  const ratioOf = (sid: number, type: string) => ratios.find((r) => r.shokuseiId === sid && r.businessType === type);
  const getters: Getters<(typeof shokusei)[number]> = { name: (r) => r.sortOrder };
  for (const t of BUSINESS_TYPES) getters[t] = (r) => Number(ratioOf(r.id, t)?.ratioPct ?? 0);
  // 「職制」列は職制の並び（sort_order）で並べる（表面と同じ順）
  return { rows: sortRows(shokusei, getters, sort), ratios, sort };
}

async function loadShokuseiSortedByOrder() {
  const rows = await db.select().from(schema.shokusei).orderBy(asc(schema.shokusei.sortOrder), asc(schema.shokusei.id));
  return { rows };
}

// ─── 担当表 ──
export async function loadAssignmentsSorted(periodId: number) {
  const [rows, shokusei, companies, sort] = await Promise.all([
    db.select().from(schema.assignments).where(eq(schema.assignments.periodId, periodId)).orderBy(asc(schema.assignments.id)),
    db.select().from(schema.shokusei).orderBy(asc(schema.shokusei.sortOrder), asc(schema.shokusei.id)),
    db.select().from(schema.companies).orderBy(asc(schema.companies.sortOrder), asc(schema.companies.id)),
    getSort("assignments"),
  ]);
  // 職制・会社は表面の並び（sort_order）の順
  const rank = (list: { id: number }[], id: number) => list.findIndex((x) => x.id === id);
  const getters: Getters<(typeof rows)[number]> = {
    shokusei: (r) => rank(shokusei, r.shokuseiId),
    company: (r) => rank(companies, r.companyId),
    startMonth: (r) => r.startMonth,
    endMonth: (r) => r.endMonth,
  };
  return { rows: sortRows(rows, getters, sort), shokusei, companies, sort };
}

// ─── メンバー ──
const ROLE_RANK = { chief: 1, lead: 2, member: 3 } as const;

export async function loadMembersSorted(q: Q = db) {
  const [members, extra, shokusei, sort] = await Promise.all([
    q.select().from(schema.members).orderBy(asc(schema.members.sortOrder), asc(schema.members.id)),
    q.select().from(schema.memberShokusei),
    q.select({ id: schema.shokusei.id, name: schema.shokusei.name }).from(schema.shokusei).orderBy(asc(schema.shokusei.sortOrder)),
    getSort("members", q),
  ]);
  const shokuseiName = (id: number | null) => (id === null ? null : (shokusei.find((s) => s.id === id)?.name ?? null));
  const rows = members.map((m) => ({
    ...m,
    extraShokuseiIds: extra.filter((e) => e.memberId === m.id).map((e) => e.shokuseiId),
  }));
  const getters: Getters<(typeof rows)[number]> = {
    name: (r) => r.name,
    // 管理者が先、その中で職制長 → 上長 → メンバー
    role: (r) => (r.isAdmin ? 0 : 10) + ROLE_RANK[r.role],
    primaryShokusei: (r) => shokuseiName(r.primaryShokuseiId),
    extraShokusei: (r) => r.extraShokuseiIds.map(shokuseiName).filter(Boolean).join("・"),
    lead: (r) => (r.leadMemberId === null ? null : (members.find((m) => m.id === r.leadMemberId)?.name ?? null)),
    status: (r) => r.archivedAt !== null,
    sortOrder: (r) => r.sortOrder,
  };
  return { rows: sortRows(rows, getters, sort), shokusei, sort };
}

/**
 * 職制・会社・メンバーの sort_order を、覚えている並びで 10, 20, 30… に振り直す。
 * 並びが sort_order そのもの（既定）なら何もしない。periodId は単価・予算の列で並べるときの期。
 */
export async function applyGlobalOrder(table: AdminTable, periodId?: number | null): Promise<void> {
  if (!GLOBAL_ORDER_TABLES.has(table)) return;
  // 並びの保存と振り直しを表ごとに 1 本ずつにする（2 人が同時に別の列で並べても、最後に覚えた並びで振り直される）。
  // 並びと行はロックを取ってから読む（ロック前に読んだ古い sort_order で更新を省かないように）
  await withSortLock(table, async (tx) => {
    const sort = await getSort(table, tx);
    if (sort.column === "sortOrder") return;
    const pid = periodId ?? (await defaultPeriodId(tx));
    const ids =
      table === "shokusei"
        ? (await loadShokuseiSorted(pid, tx)).rows.map((r) => ({ id: r.id, cur: r.sortOrder }))
        : table === "companies"
          ? (await loadCompaniesSorted(pid, tx)).rows.map((r) => ({ id: r.id, cur: r.sortOrder }))
          : (await loadMembersSorted(tx)).rows.map((r) => ({ id: r.id, cur: r.sortOrder }));
    const target = table === "shokusei" ? schema.shokusei : table === "companies" ? schema.companies : schema.members;
    for (const [i, r] of ids.entries()) {
      const next = (i + 1) * 10;
      if (r.cur !== next) await tx.update(target).set({ sortOrder: next }).where(eq(target.id, r.id));
    }
  });
}

/** 表ごとのロック（トランザクションが終わると外れる）を取ってから fn を流す。並びの保存と振り直しで使う。 */
export async function withSortLock<T>(table: AdminTable, fn: (tx: Tx) => Promise<T>): Promise<T> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`igsh_table_sort:${table}`}))`);
    return fn(tx);
  });
}
