/**
 * メンバーの雇用区分の履歴（employment_changes）の読み書き（server only）。
 * その日の区分は effective_on ≤ その日で最も新しい行（lib/pl/wage.ts の employmentOn）。行が無ければ社員。
 * 書くのは入退社の社員ページ（app/admin/employment-actions.ts と、雇用区分の文字を変えたときの lib/onoff/person-write.ts）、
 * 入退社の「職制ハブに登録する」（app/onoff/cases/hub-actions.ts）。
 */
import "server-only";
import { asc, inArray } from "drizzle-orm";
import { db, schema } from "@/db/client";
import type { EmploymentCategory } from "@/db/schema";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
const E = schema.employmentChanges;

/** 画面に出す 1 行（適用日の古い順）。 */
export type EmploymentRow = { id: number; effectiveOn: string; category: EmploymentCategory; note: string | null };

/** メンバー id → 雇用区分の履歴（適用日の古い順）。行の無い人は入らない。 */
export async function loadEmploymentRows(memberIds: readonly number[]): Promise<Map<number, EmploymentRow[]>> {
  const out = new Map<number, EmploymentRow[]>();
  if (memberIds.length === 0) return out;
  const rows = await db
    .select({ memberId: E.memberId, id: E.id, effectiveOn: E.effectiveOn, category: E.category, note: E.note })
    .from(E)
    .where(inArray(E.memberId, [...memberIds]))
    .orderBy(asc(E.effectiveOn), asc(E.id));
  for (const { memberId, ...r } of rows) {
    const list = out.get(memberId);
    if (list) list.push(r);
    else out.set(memberId, [r]);
  }
  return out;
}

/** 1 行足す。同じ人・同じ適用日の行があれば一意制約（23505）で止まる。 */
export async function insertEmploymentChange(
  q: Tx | typeof db,
  input: { memberId: number; effectiveOn: string; category: EmploymentCategory; note: string | null; createdBy: number },
): Promise<void> {
  await q.insert(E).values(input);
}
