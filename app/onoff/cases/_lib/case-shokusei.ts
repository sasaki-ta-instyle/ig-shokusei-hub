/**
 * 入社の案件の職制（案件の画面で見せる・直す）。
 * 職制ハブのメンバーにひも付いていればメンバーの主な職制（直せない＝options なし）、
 * いなければ入社のとき選んだ職制（hr_cases.shokusei_id。アーカイブしていない職制から選び直せる）。
 */
import "server-only";
import { and, asc, eq, isNull, or } from "drizzle-orm";
import { db, schema } from "@/db/client";
import type { HrCase } from "@/db/schema";

export type CaseShokusei = {
  /** 表示する職制名（無ければ null）。 */
  label: string | null;
  /** 選び直せるときの選択肢（メンバーにひも付いた案件では undefined）。 */
  options?: { id: number; name: string }[];
};

export async function loadCaseShokusei(c: Pick<HrCase, "personId" | "shokuseiId">): Promise<CaseShokusei> {
  const S = schema.shokusei;
  const M = schema.members;
  if (c.personId) {
    const [m] = await db
      .select({ primaryName: S.name })
      .from(schema.hrPeople)
      .innerJoin(M, eq(M.id, schema.hrPeople.memberId))
      .leftJoin(S, eq(S.id, M.primaryShokuseiId))
      .where(eq(schema.hrPeople.id, c.personId));
    if (m) return { label: m.primaryName ? `${m.primaryName}（職制ハブ）` : null };
  }
  const options = await db
    .select({ id: S.id, name: S.name })
    .from(S)
    .where(c.shokuseiId ? or(isNull(S.archivedAt), eq(S.id, c.shokuseiId)) : and(isNull(S.archivedAt)))
    .orderBy(asc(S.sortOrder), asc(S.id));
  return { label: options.find((o) => o.id === c.shokuseiId)?.name ?? null, options };
}
